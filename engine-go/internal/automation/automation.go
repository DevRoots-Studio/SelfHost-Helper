package automation

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"math"
	mrand "math/rand/v2"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/jobs"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
)

// ScheduleJob runs one scheduled redeploy, due at its time (ADR-0023, ADR-0048).
const ScheduleJob = "automation.schedule"

// Deployer starts a deployment on the engine's own initiative.
type Deployer interface {
	DeployRevision(s *db.ServiceRow, trigger, userID string, revision *contract.CommitRef) (*db.DeploymentRow, error)
}

// Service is a service's automatic deployments.
type Service struct {
	DB      *db.DB
	Runner  Deployer
	Secrets *secretbox.Box
	Events  *events.Bus
	Remote  *Remote
	Jobs    *jobs.Queue
	Log     func(string)
	// Location is the engine computer's time zone, which schedules run in (default: local).
	Location *time.Location
	Now      func() time.Time
	Random   func() float64
	// StartSpread spreads the first checks after a start (default 30 s).
	StartSpread time.Duration

	mu          sync.Mutex
	due         map[string]int64 // service id → when it's checked next
	workspaceID string
	wake        chan struct{}
	stop        chan struct{}
	checking    sync.Mutex // checks run one at a time: two never pull into one folder
	wg          sync.WaitGroup
}

func (a *Service) now() int64 {
	if a.Now != nil {
		return a.Now().UnixMilli()
	}
	return time.Now().UnixMilli()
}

func (a *Service) random() float64 {
	if a.Random != nil {
		return a.Random()
	}
	return mrand.Float64()
}

func (a *Service) loc() *time.Location {
	if a.Location != nil {
		return a.Location
	}
	return time.Local
}

func (a *Service) warn(err error) {
	if err != nil && a.Log != nil {
		a.Log("Automation: " + err.Error())
	}
}

// TimeZone is the zone's IANA name, as the client shows it.
func (a *Service) TimeZone() string {
	name := a.loc().String()
	if name == "Local" {
		if tz := localZoneName(); tz != "" {
			return tz
		}
		return "UTC"
	}
	return name
}

func (a *Service) init() {
	if a.due == nil {
		a.due = map[string]int64{}
		a.wake = make(chan struct{}, 1)
	}
}

func (a *Service) poke() {
	a.mu.Lock()
	a.init()
	w := a.wake
	a.mu.Unlock()
	select {
	case w <- struct{}{}:
	default:
	}
}

// Automation is a service's automatic deployments as the API returns them.
type Automation struct {
	ServiceID string        `json:"serviceId"`
	Git       GitWatch      `json:"git"`
	Schedule  ScheduleState `json:"schedule"`
}

// GitWatch is push-to-deploy's settings and state.
type GitWatch struct {
	Mode            string   `json:"mode"`
	Branch          *string  `json:"branch"`
	IntervalMinutes int      `json:"intervalMinutes"`
	Tracking        *string  `json:"tracking"`
	LastCheckedAt   *int64   `json:"lastCheckedAt"`
	NextCheckAt     *int64   `json:"nextCheckAt"`
	Error           *string  `json:"error"`
	Pending         *Pending `json:"pending"`
	Webhook         *Webhook `json:"webhook"`
}

// Webhook is a service's webhook address (the client puts the engine's address first).
type Webhook struct {
	Path           string `json:"path"`
	LastDeliveryAt *int64 `json:"lastDeliveryAt"`
}

// ScheduleState is the schedule and its runs.
type ScheduleState struct {
	Schedule   *Schedule `json:"schedule"`
	TimeZone   string    `json:"timeZone"`
	NextRunAt  *int64    `json:"nextRunAt"`
	LastRunAt  *int64    `json:"lastRunAt"`
	LastResult *string   `json:"lastResult"`
}

func pe(code, msg string) error { return &projects.Error{Code: code, Message: msg} }

func (a *Service) service(ctx context.Context, workspaceID, id string) (*db.ServiceRow, error) {
	s, err := db.GetService(ctx, a.DB, workspaceID, id)
	if err == nil && s == nil {
		err = pe("NOT_FOUND", "App not found")
	}
	return s, err
}

func (a *Service) audit(ctx context.Context, q db.Querier, workspaceID, action, target string, meta map[string]any, c *projects.Caller) error {
	entry := db.Audit{ID: ids.UUIDv7(), WorkspaceID: workspaceID, Action: action, Target: target, Metadata: meta, At: a.now()}
	if c != nil {
		entry.ActorUserID, entry.ActorDevID = c.UserID, c.DeviceID
	}
	return db.AppendAudit(ctx, q, entry)
}

func (a *Service) changed(s *db.ServiceRow) {
	if a.Events != nil {
		a.Events.Emit("automation.changed", s.WorkspaceID, map[string]any{"projectId": s.ProjectID, "serviceId": s.ID})
	}
}

func (a *Service) view(s *db.ServiceRow, r Row) Automation {
	on := r.GitMode != "off"
	git := GitWatch{Mode: r.GitMode, Branch: r.GitBranch, IntervalMinutes: r.GitIntervalMinutes}
	if t, err := a.Remote.Target(s.Source.Path, r.GitBranch); err == nil {
		tracking := t.Remote + "/" + t.Branch
		git.Tracking = &tracking
	}
	if on {
		git.LastCheckedAt, git.Error = r.GitLastCheckedAt, r.GitError
		a.mu.Lock()
		if at, ok := a.due[s.ID]; ok {
			git.NextCheckAt = &at
		}
		a.mu.Unlock()
		if r.GitMode == "notify" {
			git.Pending = r.GitPending
		}
	}
	if r.WebhookID != nil {
		git.Webhook = &Webhook{Path: "/hooks/" + *r.WebhookID, LastDeliveryAt: r.WebhookLastAt}
	}
	sched := ScheduleState{Schedule: r.Schedule, TimeZone: a.TimeZone(), LastRunAt: r.ScheduleLastRunAt}
	if r.Schedule != nil {
		sched.NextRunAt, sched.LastResult = r.ScheduleNextRunAt, r.ScheduleLastResult
	}
	return Automation{ServiceID: s.ID, Git: git, Schedule: sched}
}

// Get is a service's automation.
func (a *Service) Get(ctx context.Context, c projects.Caller, id string) (Automation, error) {
	s, err := a.service(ctx, c.WorkspaceID, id)
	if err != nil {
		return Automation{}, err
	}
	r, err := getRow(ctx, a.DB, c.WorkspaceID, s.ID, a.now())
	if err != nil {
		return Automation{}, err
	}
	return a.view(s, r), nil
}

// SetGit turns push-to-deploy on or off, and sets the branch and how often it looks.
func (a *Service) SetGit(ctx context.Context, c projects.Caller, id, mode string, branch *string, interval int) (Automation, error) {
	s, err := a.service(ctx, c.WorkspaceID, id)
	if err != nil {
		return Automation{}, err
	}
	before, err := getRow(ctx, a.DB, c.WorkspaceID, s.ID, a.now())
	if err != nil {
		return Automation{}, err
	}
	retarget := before.GitMode != mode || (before.GitBranch == nil) != (branch == nil) ||
		(branch != nil && before.GitBranch != nil && *before.GitBranch != *branch)
	patch := Patch{"git_mode": mode, "git_branch": branch, "git_interval_minutes": interval}
	if retarget {
		// A new branch or mode starts over: nothing seen, nothing waiting, no backoff.
		patch["git_seen_commit"], patch["git_pending"], patch["git_error"], patch["git_failures"] = nil, nil, nil, 0
	}
	if mode == "off" {
		patch["git_last_checked_at"] = nil
	}
	err = a.DB.Tx(ctx, func(tx *sql.Tx) error {
		if err := save(ctx, tx, c.WorkspaceID, s.ID, a.now(), patch); err != nil {
			return err
		}
		return a.audit(ctx, tx, c.WorkspaceID, "automation.git_updated", s.ID,
			map[string]any{"mode": mode, "branch": branch, "intervalMinutes": interval}, &c)
	})
	if err != nil {
		return Automation{}, err
	}
	a.mu.Lock()
	a.init()
	if mode == "off" {
		delete(a.due, s.ID)
	} else {
		a.due[s.ID] = a.now()
	}
	a.mu.Unlock()
	a.poke()
	a.changed(s)
	return a.Get(ctx, c, s.ID)
}

func scheduleKey(serviceID string) string { return "schedule:" + serviceID }

type schedulePayload struct {
	ServiceID string `json:"serviceId"`
	At        int64  `json:"at"`
}

// SetSchedule sets (or clears, with nil) the schedule that redeploys a service, and queues its
// next run. A schedule that never runs (30 February) is refused.
func (a *Service) SetSchedule(ctx context.Context, c projects.Caller, id string, schedule *Schedule) (Automation, error) {
	s, err := a.service(ctx, c.WorkspaceID, id)
	if err != nil {
		return Automation{}, err
	}
	var next *int64
	if schedule != nil {
		n, err := Validate(*schedule, a.now(), a.loc())
		if err != nil {
			var se *ScheduleError
			if errors.As(err, &se) {
				return Automation{}, pe("BAD_REQUEST", se.Message)
			}
			return Automation{}, err
		}
		next = &n
	}
	if err := a.Jobs.CancelKey(ctx, scheduleKey(s.ID), ScheduleJob); err != nil {
		return Automation{}, err
	}
	err = a.DB.Tx(ctx, func(tx *sql.Tx) error {
		if err := save(ctx, tx, c.WorkspaceID, s.ID, a.now(), Patch{"schedule": schedule, "schedule_next_run_at": next, "schedule_last_result": nil}); err != nil {
			return err
		}
		if next != nil {
			if _, err := a.Jobs.Enqueue(ctx, tx, ScheduleJob, schedulePayload{s.ID, *next},
				jobs.Options{WorkspaceID: c.WorkspaceID, Key: scheduleKey(s.ID), RunAfter: *next}); err != nil {
				return err
			}
		}
		return a.audit(ctx, tx, c.WorkspaceID, "automation.schedule_updated", s.ID, map[string]any{"schedule": schedule}, &c)
	})
	if err != nil {
		return Automation{}, err
	}
	a.Jobs.Kick()
	a.changed(s)
	return a.Get(ctx, c, s.ID)
}

// SetWebhook makes a webhook (or a new secret for it), or removes it. The secret is returned
// once; the engine keeps it sealed.
func (a *Service) SetWebhook(ctx context.Context, c projects.Caller, id, action string) (Automation, *string, error) {
	s, err := a.service(ctx, c.WorkspaceID, id)
	if err != nil {
		return Automation{}, nil, err
	}
	r, err := getRow(ctx, a.DB, c.WorkspaceID, s.ID, a.now())
	if err != nil {
		return Automation{}, nil, err
	}
	var secret *string
	patch := Patch{"webhook_id": nil, "webhook_secret": nil, "webhook_last_at": nil}
	if action != "remove" {
		raw := make([]byte, 32)
		_, _ = rand.Read(raw)
		plain := hex.EncodeToString(raw)
		secret = &plain
		// A new secret keeps the address; a new webhook gets a new one.
		hookID := ""
		if action == "rotate" && r.WebhookID != nil {
			hookID = *r.WebhookID
		} else {
			idBytes := make([]byte, 18)
			_, _ = rand.Read(idBytes)
			hookID = base64.RawURLEncoding.EncodeToString(idBytes)
		}
		patch = Patch{"webhook_id": hookID, "webhook_secret": a.Secrets.Encrypt(plain)}
		if action == "create" {
			patch["webhook_last_at"] = nil
		}
	}
	if err := save(ctx, a.DB, c.WorkspaceID, s.ID, a.now(), patch); err != nil {
		return Automation{}, nil, err
	}
	verb := map[string]string{"remove": "removed", "rotate": "rotated", "create": "created"}[action]
	if err := a.audit(ctx, a.DB, c.WorkspaceID, "service.webhook_"+verb, s.ID, nil, &c); err != nil {
		return Automation{}, nil, err
	}
	a.changed(s)
	out, err := a.Get(ctx, c, s.ID)
	return out, secret, err
}

// Check looks at the remote now ("Check now").
func (a *Service) Check(ctx context.Context, c projects.Caller, id string) (Automation, error) {
	s, err := a.service(ctx, c.WorkspaceID, id)
	if err != nil {
		return Automation{}, err
	}
	r, err := getRow(ctx, a.DB, c.WorkspaceID, s.ID, a.now())
	if err != nil {
		return Automation{}, err
	}
	if r.GitMode == "off" {
		return Automation{}, pe("PRECONDITION_FAILED", "Turn on deploying from Git first.")
	}
	if err := a.check(ctx, c.WorkspaceID, map[string]bool{s.ID: true}); err != nil {
		return Automation{}, err
	}
	a.poke()
	return a.Get(ctx, c, s.ID)
}

// DeployPending brings in the commits a notify-only service waits on (fast-forward only) and
// deploys them; refused, with the reason, when that isn't possible.
func (a *Service) DeployPending(ctx context.Context, c projects.Caller, id string) (*contract.Deployment, error) {
	s, err := a.service(ctx, c.WorkspaceID, id)
	if err != nil {
		return nil, err
	}
	if s.Plan == nil {
		return nil, pe("PRECONDITION_FAILED", "This app has no start command yet.")
	}
	r, err := getRow(ctx, a.DB, c.WorkspaceID, s.ID, a.now())
	if err != nil {
		return nil, err
	}
	a.checking.Lock()
	revision, err := func() (contract.CommitRef, error) {
		t, err := a.Remote.Target(s.Source.Path, r.GitBranch)
		if err != nil {
			return contract.CommitRef{}, err
		}
		return a.Remote.FastForward(t)
	}()
	a.checking.Unlock()
	if err != nil {
		var p *Problem
		if errors.As(err, &p) {
			a.warn(save(ctx, a.DB, c.WorkspaceID, s.ID, a.now(), Patch{"git_error": p.Message}))
			a.changed(s)
			return nil, pe("PRECONDITION_FAILED", p.Message)
		}
		return nil, err
	}
	d, err := a.Runner.DeployRevision(s, "git", c.UserID, &revision)
	if err != nil {
		return nil, err
	}
	if err := save(ctx, a.DB, c.WorkspaceID, s.ID, a.now(), Patch{"git_pending": nil, "git_error": nil, "git_seen_commit": revision.Commit}); err != nil {
		return nil, err
	}
	if err := a.audit(ctx, a.DB, c.WorkspaceID, "service.deployed", s.ID, map[string]any{"number": d.Number, "commit": revision.Commit}, &c); err != nil {
		return nil, err
	}
	a.changed(s)
	return projects.ToDeployment(*d), nil
}

// Deliver handles a webhook delivery, unauthenticated until its signature checks out. A push
// makes the engine look at the remote now, as "Check now" does, after answering.
func (a *Service) Deliver(ctx context.Context, webhookID string, headers map[string]string, body []byte) (Verdict, bool, error) {
	r, err := byWebhook(ctx, a.DB, webhookID)
	if err != nil || r == nil || r.WebhookSecret == nil {
		return Verdict{}, false, err
	}
	secret, err := a.Secrets.Decrypt(*r.WebhookSecret)
	if err != nil {
		return Verdict{Kind: "unauthorized"}, true, nil
	}
	v := VerifyWebhook(headers, body, secret)
	if v.Kind == "unauthorized" {
		return v, true, nil
	}
	if err := save(ctx, a.DB, r.WorkspaceID, r.ServiceID, a.now(), Patch{"webhook_last_at": a.now()}); err != nil {
		return v, true, err
	}
	if s, _ := db.GetService(ctx, a.DB, r.WorkspaceID, r.ServiceID); s != nil {
		a.changed(s)
	}
	if v.Kind == "push" && r.GitMode != "off" {
		// Providers time out after ~10 s: answered at once, checked after.
		go func() { a.warn(a.check(context.Background(), r.WorkspaceID, map[string]bool{r.ServiceID: true})) }()
	}
	return v, true, nil
}

// --- the watcher ----------------------------------------------------------------------------

// Start watches the workspace's services and runs their schedules. Checks due while the engine
// was off go soon, spread out.
func (a *Service) Start(ctx context.Context, workspaceID string) error {
	a.Jobs.Register(ScheduleJob, jobs.Handler{
		Concurrency: 2,
		// Safe to repeat: a run that already moved its schedule on finds `at` replaced.
		OnInterrupted: "retry",
		Run: func(ctx context.Context, j jobs.Job) error {
			var p schedulePayload
			if err := json.Unmarshal(j.Payload, &p); err != nil {
				return err
			}
			return a.runSchedule(ctx, j.WorkspaceID, p)
		},
	})
	rows, err := listActive(ctx, a.DB, workspaceID)
	if err != nil {
		return err
	}
	now := a.now()
	spread := a.StartSpread
	if spread == 0 {
		spread = 30 * time.Second
	}
	a.mu.Lock()
	a.init()
	a.workspaceID = workspaceID
	a.stop = make(chan struct{})
	for _, r := range rows {
		if r.GitMode == "off" {
			continue
		}
		soon := now + int64(math.Round(a.random()*float64(spread.Milliseconds())))
		next := soon
		if r.GitLastCheckedAt != nil {
			next = *r.GitLastCheckedAt + NextCheckDelay(PollMinutes(r.GitIntervalMinutes, r.WebhookLastAt, now), r.GitFailures, func() float64 { return 0.5 })
		}
		a.due[r.ServiceID] = max(soon, next)
	}
	a.mu.Unlock()
	if err := a.reconcileSchedules(ctx, workspaceID, rows); err != nil {
		return err
	}
	a.wg.Add(1)
	go a.loop()
	return nil
}

// Stop ends the watcher (the job queue stops on its own).
func (a *Service) Stop() {
	a.mu.Lock()
	stop := a.stop
	a.stop = nil
	a.mu.Unlock()
	if stop != nil {
		close(stop)
		a.wg.Wait()
	}
}

func (a *Service) loop() {
	defer a.wg.Done()
	for {
		a.mu.Lock()
		wait := 6 * time.Hour
		now := a.now()
		for _, at := range a.due {
			wait = min(wait, time.Duration(max(0, at-now))*time.Millisecond)
		}
		stop, wake, workspaceID := a.stop, a.wake, a.workspaceID
		a.mu.Unlock()
		timer := time.NewTimer(wait)
		select {
		case <-stop:
			timer.Stop()
			return
		case <-wake:
			timer.Stop()
			continue
		case <-timer.C:
		}
		a.mu.Lock()
		due := map[string]bool{}
		now = a.now()
		for id, at := range a.due {
			if at <= now {
				due[id] = true
			}
		}
		a.mu.Unlock()
		if len(due) > 0 {
			a.warn(a.check(context.Background(), workspaceID, due))
		}
	}
}

// Forget stops watching removed services.
func (a *Service) Forget(ids []string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for _, id := range ids {
		delete(a.due, id)
	}
}

type member struct {
	row     Row
	service *db.ServiceRow
}

// check looks at the remote branch of each due service once, with every service following it.
func (a *Service) check(ctx context.Context, workspaceID string, due map[string]bool) error {
	a.checking.Lock()
	defer a.checking.Unlock()
	rows, err := listActive(ctx, a.DB, workspaceID)
	if err != nil {
		return err
	}
	watched := map[string]bool{}
	var active []Row
	for _, r := range rows {
		if r.GitMode != "off" {
			watched[r.ServiceID] = true
			active = append(active, r)
		}
	}
	a.mu.Lock()
	for id := range due {
		if !watched[id] {
			delete(a.due, id)
		}
	}
	a.mu.Unlock()
	type group struct {
		target  Target
		members []member
	}
	groups := map[Target]*group{}
	var order []Target
	for _, r := range active {
		s, err := db.GetService(ctx, a.DB, workspaceID, r.ServiceID)
		if err != nil {
			return err
		}
		if s == nil {
			a.Forget([]string{r.ServiceID})
			continue
		}
		t, err := a.Remote.Target(s.Source.Path, r.GitBranch)
		if err != nil {
			var p *Problem
			if !errors.As(err, &p) {
				return err
			}
			if due[r.ServiceID] {
				a.apply(ctx, member{r, s}, Outcome{Kind: "unreachable", Error: p.Message}, nil)
			}
			continue
		}
		if groups[t] == nil {
			groups[t] = &group{target: t}
			order = append(order, t)
		}
		groups[t].members = append(groups[t].members, member{r, s})
	}
	for _, t := range order {
		g := groups[t]
		anyDue := false
		watchers := make([]Watcher, len(g.members))
		for i, m := range g.members {
			anyDue = anyDue || due[m.row.ServiceID]
			mode := "notify"
			if m.row.GitMode == "deploy" {
				mode = "deploy"
			}
			watchers[i] = Watcher{ServiceID: m.row.ServiceID, Mode: mode, Pending: m.row.GitPending}
		}
		if !anyDue {
			continue
		}
		outcomes := CheckTarget(a.Remote, g.target, watchers)
		for _, m := range g.members {
			if o, ok := outcomes[m.row.ServiceID]; ok {
				target := g.target
				a.apply(ctx, m, o, &target)
			}
		}
	}
	return nil
}

// autoDeploy deploys on the engine's own initiative. An app someone stopped stays stopped: it
// picks up the change the next time someone starts it. The result is {deployed: n} or
// {skipped: why}; err is a deployment that couldn't start.
func (a *Service) autoDeploy(ctx context.Context, s *db.ServiceRow, trigger string, revision *contract.CommitRef) (map[string]any, error) {
	if s.Plan == nil {
		return map[string]any{"skipped": "The app has no start command yet."}, nil
	}
	latest, err := db.ListDeployments(ctx, a.DB, s.WorkspaceID, s.ID, 1)
	if err != nil {
		return nil, err
	}
	if len(latest) == 1 && latest[0].State == "stopped" {
		return map[string]any{"skipped": "The app is stopped, so it wasn't started."}, nil
	}
	d, err := a.Runner.DeployRevision(s, trigger, "", revision)
	if err != nil {
		return nil, err
	}
	return map[string]any{"deployed": d.Number}, nil
}

// apply records what a check found, deploys what was pulled, and plans the next check.
func (a *Service) apply(ctx context.Context, m member, o Outcome, target *Target) {
	r, s := m.row, m.service
	now := a.now()
	var tracking any
	if target != nil {
		tracking = target.Remote + "/" + target.Branch
	}
	patch := Patch{"git_last_checked_at": now}
	failures := 0
	switch o.Kind {
	case "current":
		patch["git_error"], patch["git_pending"] = nil, nil
	case "pending":
		patch["git_error"], patch["git_pending"] = nil, o.Pending
		if r.GitSeenCommit == nil || *r.GitSeenCommit != o.RemoteCommit {
			a.warn(a.audit(ctx, a.DB, s.WorkspaceID, "automation.git_pending", s.ID,
				map[string]any{"commit": o.Pending.Latest.Commit, "count": o.Pending.Count, "branch": tracking}, nil))
		}
	case "pulled":
		result, err := a.autoDeploy(ctx, s, "git", o.Revision)
		if err != nil {
			result = map[string]any{"skipped": "Pulled, but couldn't deploy: " + err.Error()}
		}
		patch["git_error"] = result["skipped"]
		patch["git_pending"] = nil
		meta := map[string]any{"commit": o.Revision.Commit, "branch": tracking}
		for k, v := range result {
			meta[k] = v
		}
		a.warn(a.audit(ctx, a.DB, s.WorkspaceID, "automation.git_deployed", s.ID, meta, nil))
	case "blocked":
		patch["git_error"], patch["git_pending"] = o.Error, nil
		if r.GitError == nil || *r.GitError != o.Error || r.GitSeenCommit == nil || *r.GitSeenCommit != o.RemoteCommit {
			a.warn(a.audit(ctx, a.DB, s.WorkspaceID, "automation.git_blocked", s.ID,
				map[string]any{"commit": o.RemoteCommit, "branch": tracking, "error": o.Error}, nil))
		}
	case "unreachable":
		failures = r.GitFailures + 1
		patch["git_error"] = o.Error
	}
	patch["git_failures"] = failures
	if o.RemoteCommit != "" {
		patch["git_seen_commit"] = o.RemoteCommit
	}
	a.warn(save(ctx, a.DB, s.WorkspaceID, s.ID, now, patch))
	// With a working webhook, polling is only a safety net (ADR-0034).
	minutes := PollMinutes(r.GitIntervalMinutes, r.WebhookLastAt, now)
	a.mu.Lock()
	a.init()
	a.due[s.ID] = now + NextCheckDelay(minutes, failures, a.random)
	a.mu.Unlock()
	a.changed(s)
}

// --- schedules --------------------------------------------------------------------------------

// reconcileSchedules queues a run for any schedule that lost its job.
func (a *Service) reconcileSchedules(ctx context.Context, workspaceID string, rows []Row) error {
	for _, r := range rows {
		if r.Schedule == nil {
			continue
		}
		open, err := a.Jobs.Open(ctx, scheduleKey(r.ServiceID), ScheduleJob)
		if err != nil {
			return err
		}
		if len(open) > 0 {
			continue
		}
		at := int64(0)
		if r.ScheduleNextRunAt != nil {
			at = *r.ScheduleNextRunAt
		} else if at, err = NextRun(*r.Schedule, a.now(), a.loc()); err != nil || at == 0 {
			continue
		}
		err = a.DB.Tx(ctx, func(tx *sql.Tx) error {
			if err := save(ctx, tx, workspaceID, r.ServiceID, a.now(), Patch{"schedule_next_run_at": at}); err != nil {
				return err
			}
			_, err := a.Jobs.Enqueue(ctx, tx, ScheduleJob, schedulePayload{r.ServiceID, at},
				jobs.Options{WorkspaceID: workspaceID, Key: scheduleKey(r.ServiceID), RunAfter: at})
			return err
		})
		if err != nil {
			return err
		}
		a.Jobs.Kick()
	}
	return nil
}

func (a *Service) runSchedule(ctx context.Context, workspaceID string, p schedulePayload) error {
	r, err := getRow(ctx, a.DB, workspaceID, p.ServiceID, a.now())
	if err != nil {
		return err
	}
	if r.Schedule == nil || r.ScheduleNextRunAt == nil || *r.ScheduleNextRunAt != p.At {
		return nil // replaced by a newer run
	}
	s, err := db.GetService(ctx, a.DB, workspaceID, p.ServiceID)
	if err != nil || s == nil {
		return err
	}
	now := a.now()
	// Counted from now, not from `at`: runs missed while the engine was off run once.
	next, _ := NextRun(*r.Schedule, now, a.loc())
	var nextAt *int64
	if next != 0 {
		nextAt = &next
	}
	err = a.DB.Tx(ctx, func(tx *sql.Tx) error {
		if err := save(ctx, tx, workspaceID, p.ServiceID, now, Patch{"schedule_last_run_at": now, "schedule_next_run_at": nextAt, "schedule_last_result": nil}); err != nil {
			return err
		}
		if nextAt == nil {
			return nil
		}
		_, err := a.Jobs.Enqueue(ctx, tx, ScheduleJob, schedulePayload{p.ServiceID, next},
			jobs.Options{WorkspaceID: workspaceID, Key: scheduleKey(p.ServiceID), RunAfter: next})
		return err
	})
	if err != nil {
		return err
	}
	a.Jobs.Kick()
	result, err := a.autoDeploy(ctx, s, "schedule", nil)
	if err != nil {
		result = map[string]any{"skipped": "Couldn't redeploy: " + err.Error()}
	}
	var last any
	if skipped, ok := result["skipped"]; ok {
		last = skipped
	}
	if err := save(ctx, a.DB, workspaceID, p.ServiceID, a.now(), Patch{"schedule_last_result": last}); err != nil {
		return err
	}
	if late := now - p.At; late > 60_000 {
		result["late"] = late
	}
	a.warn(a.audit(ctx, a.DB, workspaceID, "automation.schedule_ran", p.ServiceID, result, nil))
	a.changed(s)
	return nil
}
