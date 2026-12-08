package projects

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/logs"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
)

// InProgress deployments are still running their steps; Live ones may have a running app.
var (
	InProgress = []string{"queued", "preparing", "building", "starting"}
	Live       = append(append([]string{}, InProgress...), "running")
)

const stopGrace = 10 * time.Second

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

// DeployError is a failure with a message already fit for the user.
type DeployError struct{ msg string }

func (e *DeployError) Error() string { return e.msg }

// Runner runs deployments through the state machine (02-domain-model):
// queued → building → starting → running, or failed. A new deployment of a service cancels one
// in progress; the previous app keeps serving until the new one has been built.
//
// The TypeScript engine runs each deployment as a durable job, so one interrupted by a restart
// starts over; here it's marked failed at the next start (durable jobs: ADR-0060, later).
type Runner struct {
	DB         *db.DB
	Driver     *native.Driver
	Secrets    *secretbox.Box
	LogsDir    string
	StartWait  time.Duration
	SettleWait time.Duration
	Events     *events.Bus

	mu      sync.Mutex
	running map[string]*job // by service id
}

type job struct {
	cancel context.CancelFunc
	done   chan struct{}
}

func (r *Runner) LogDir(serviceID string) string { return filepath.Join(r.LogsDir, serviceID) }

func nullTime(ms int64) sql.NullInt64 { return sql.NullInt64{Int64: ms, Valid: true} }
func nowMs() int64                    { return time.Now().UnixMilli() }

func (r *Runner) setState(d *db.DeploymentRow, state string, patch func(*db.DeploymentRow)) error {
	d.State = state
	if patch != nil {
		patch(d)
	}
	if err := db.UpdateDeployment(context.Background(), r.DB, d); err != nil {
		return err
	}
	r.emitDeployment(d)
	return nil
}

func (r *Runner) projectOf(workspaceID, serviceID string) string {
	row, err := db.GetService(context.Background(), r.DB, workspaceID, serviceID)
	if err != nil || row == nil {
		return ""
	}
	return row.ProjectID
}

func (r *Runner) emitDeployment(d *db.DeploymentRow) {
	if r.Events == nil {
		return
	}
	var errText any
	if d.Error.Valid {
		errText = d.Error.String
	}
	r.Events.Emit("deployment.state_changed", d.WorkspaceID, map[string]any{
		"projectId": r.projectOf(d.WorkspaceID, d.ServiceID), "serviceId": d.ServiceID, "deploymentId": d.ID,
		"number": d.Number, "state": d.State, "error": errText,
	})
}

func finished(errText string) func(*db.DeploymentRow) {
	return func(d *db.DeploymentRow) {
		d.FinishedAt = nullTime(nowMs())
		if errText != "" {
			d.Error = sql.NullString{String: errText, Valid: true}
		}
	}
}

// cancel stops a deployment in progress for the service and waits for it to end.
func (r *Runner) cancel(serviceID string) {
	r.mu.Lock()
	j := r.running[serviceID]
	r.mu.Unlock()
	if j != nil {
		j.cancel()
		<-j.done
	}
}

// Busy lists services with a deployment in progress.
func (r *Runner) Busy() map[string]bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := map[string]bool{}
	for id := range r.running {
		out[id] = true
	}
	return out
}

// Deploy creates a deployment and starts it.
func (r *Runner) Deploy(s *db.ServiceRow, trigger, userID string) (*db.DeploymentRow, error) {
	return r.DeployRevision(s, trigger, userID, nil)
}

// DeployRevision deploys, recording the commit it was made from (push-to-deploy).
func (r *Runner) DeployRevision(s *db.ServiceRow, trigger, userID string, revision *contract.CommitRef) (*db.DeploymentRow, error) {
	if s.Plan == nil {
		return nil, errors.New("this service has no plan to deploy yet")
	}
	r.cancel(s.ID)
	ctx := context.Background()
	d := &db.DeploymentRow{
		ID: ids.UUIDv7(), WorkspaceID: s.WorkspaceID, ServiceID: s.ID, Trigger: trigger, Revision: revision,
		Plan: *s.Plan, State: "queued", CreatedAt: nowMs(),
		CreatedByUserID: sql.NullString{String: userID, Valid: userID != ""},
	}
	err := r.DB.Tx(ctx, func(tx *sql.Tx) error {
		n, err := db.NextDeploymentNumber(ctx, tx, s.WorkspaceID, s.ID)
		if err != nil {
			return err
		}
		d.Number = n
		return db.InsertDeployment(ctx, tx, *d)
	})
	if err != nil {
		return nil, err
	}
	r.emitDeployment(d)
	jobCtx, cancel := context.WithCancel(context.Background())
	j := &job{cancel: cancel, done: make(chan struct{})}
	r.mu.Lock()
	if r.running == nil {
		r.running = map[string]*job{}
	}
	r.running[s.ID] = j
	r.mu.Unlock()
	service := *s
	run := *d
	go func() {
		defer func() {
			r.mu.Lock()
			if r.running[service.ID] == j {
				delete(r.running, service.ID)
			}
			r.mu.Unlock()
			close(j.done)
		}()
		r.run(jobCtx, &service, &run)
	}()
	return d, nil
}

// Stop stops a service's app and any deployment in progress.
func (r *Runner) Stop(s *db.ServiceRow) error {
	r.cancel(s.ID)
	log := logs.NewWriter(r.LogDir(s.ID), "")
	if err := r.Driver.Stop(s.ID, stopGrace); err != nil {
		return err
	}
	ctx := context.Background()
	live, err := db.DeploymentsInState(ctx, r.DB, s.WorkspaceID, Live)
	if err != nil {
		return err
	}
	for i := range live {
		if live[i].ServiceID == s.ID {
			_ = r.setState(&live[i], "stopped", finished(""))
		}
	}
	log.System("Stopped")
	return nil
}

// Statuses is each service's app status, by service id; nil when the supervisor isn't running
// (then nothing is known, unless nothing was ever started).
func (r *Runner) Statuses() map[string]string {
	states := r.Driver.Statuses()
	if states == nil {
		return nil
	}
	out := map[string]string{}
	for id, p := range states {
		out[id] = native.StatusOf(p.State)
	}
	for id := range r.Busy() {
		if _, ok := out[id]; !ok {
			out[id] = "starting"
		}
	}
	return out
}

// OnProcessState records crashes the supervisor reports.
func (r *Runner) OnProcessState(workspaceID string, state supervisor.State) {
	if r.Events != nil {
		if projectID := r.projectOf(workspaceID, state.ID); projectID != "" {
			status := state.State
			if status == "exited" {
				status = "stopped"
			}
			r.Events.Emit("service.status_changed", workspaceID, map[string]any{
				"projectId": projectID, "serviceId": state.ID, "status": status,
			})
		}
	}
	if state.State != "crashed" || r.Busy()[state.ID] {
		return
	}
	live, err := db.DeploymentsInState(context.Background(), r.DB, workspaceID, []string{"running"})
	if err != nil {
		return
	}
	for i := range live {
		if live[i].ServiceID == state.ID {
			_ = r.setState(&live[i], "crashed", finished("The app keeps crashing, so it was stopped. The logs show why."))
		}
	}
}

// Reconcile runs after the engine starts: deployments interrupted mid-way failed; running ones
// whose app is gone (e.g. after a reboot) are redeployed when the service starts automatically.
func (r *Runner) Reconcile(workspaceID string) error {
	ctx := context.Background()
	live, err := db.DeploymentsInState(ctx, r.DB, workspaceID, Live)
	if err != nil {
		return err
	}
	liveServices := map[string]bool{}
	for _, d := range live {
		liveServices[d.ServiceID] = true
	}
	services, err := db.ListServices(ctx, r.DB, workspaceID, "")
	if err != nil {
		return err
	}
	byID := map[string]*db.ServiceRow{}
	for i := range services {
		byID[services[i].ID] = &services[i]
	}
	// "Start with the computer" also covers apps whose last run crashed.
	for i := range services {
		s := &services[i]
		if !s.AutoStart || s.Plan == nil || liveServices[s.ID] {
			continue
		}
		latest, err := db.ListDeployments(ctx, r.DB, workspaceID, s.ID, 1)
		if err == nil && len(latest) == 1 && latest[0].State == "crashed" {
			_, _ = r.Deploy(s, "autostart", "")
		}
	}
	if len(live) == 0 {
		return nil // nothing to check: don't start the supervisor for nothing
	}
	var statuses map[string]string
	if sv, err := r.Driver.Supervisor.Get(); err == nil {
		if list, err := sv.List(); err == nil {
			statuses = map[string]string{}
			for _, p := range list {
				statuses[p.ID] = native.StatusOf(p.State)
			}
		}
	}
	for i := range live {
		d := &live[i]
		if d.State != "running" {
			_ = r.setState(d, "failed", finished("The engine restarted while this deployment was running. Deploy again."))
			continue
		}
		if statuses == nil {
			continue // the supervisor can't say: leave things as they are
		}
		if st, ok := statuses[d.ServiceID]; ok && st != "stopped" && st != "crashed" {
			continue
		}
		if s := byID[d.ServiceID]; s != nil && s.AutoStart {
			_ = r.setState(d, "superseded", finished(""))
			_, _ = r.Deploy(s, "autostart", "")
		} else {
			_ = r.setState(d, "stopped", finished(""))
		}
	}
	return nil
}

// ServiceEnv is the environment an app starts with: plan defaults, then the user's settings
// (secrets decrypted), then what the engine owns (PORT). Reports missing required settings.
func ServiceEnv(plan contract.Plan, settings []db.EnvRow, box *secretbox.Box, port *int) (map[string]string, []string, error) {
	env := map[string]string{}
	for _, v := range plan.Env {
		if v.Default != nil {
			env[v.Key] = *v.Default
		}
	}
	for _, s := range settings {
		value := s.Value
		if s.Secret {
			plain, err := box.Decrypt(s.Value)
			if err != nil {
				return nil, nil, fmt.Errorf("couldn't read the secret %s: %w", s.Key, err)
			}
			value = plain
		}
		env[s.Key] = value
	}
	if port != nil {
		env["PORT"] = strconv.Itoa(*port)
	}
	var missing []string
	for _, v := range plan.Env {
		if v.Required && env[v.Key] == "" {
			missing = append(missing, v.Key)
		}
	}
	return env, missing, nil
}

func servesPort(p contract.Plan) bool { return p.StaticOutput != nil || len(p.Ports) > 0 }

func (r *Runner) run(ctx context.Context, s *db.ServiceRow, d *db.DeploymentRow) {
	log := logs.NewWriter(r.LogDir(s.ID), d.ID)
	defer log.Flush()
	plan := d.Plan
	var port *int
	if s.Port.Valid {
		p := int(s.Port.Int64)
		port = &p
	}
	err := func() error {
		log.System(fmt.Sprintf("Deployment #%d started", d.Number))
		settings, err := db.ListEnv(ctx, r.DB, s.WorkspaceID, s.ID)
		if err != nil {
			return err
		}
		env, missing, err := ServiceEnv(plan, settings, r.Secrets, port)
		if err != nil {
			return err
		}
		if len(missing) > 0 {
			plural := ""
			if len(missing) > 1 {
				plural = "s"
			}
			return &DeployError{fmt.Sprintf("Fill in the required setting%s: %s", plural, strings.Join(missing, ", "))}
		}
		if _, err := os.Stat(s.Source.Path); err != nil {
			return &DeployError{"The project folder is gone: " + s.Source.Path}
		}
		if s.Driver != "native" {
			return &DeployError{fmt.Sprintf("Running apps with %s isn't supported by this engine yet", s.Driver)}
		}
		c := native.Context{
			ServiceID: s.ID, DeploymentID: d.ID, SourceRoot: s.Source.Path, Env: env,
			RestartPolicy: s.RestartPolicy, LogDir: r.LogDir(s.ID),
			Log: func(line, stream string) { log.Line(stream, line) },
		}
		if err := r.setState(d, "building", func(d *db.DeploymentRow) { d.StartedAt = nullTime(nowMs()) }); err != nil {
			return err
		}
		launch, err := r.Driver.Prepare(ctx, c, plan)
		if err != nil {
			return err
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		// Swap: stop the previous app only now that the new build succeeded.
		r.retirePrevious(s, d, log)
		serves := servesPort(plan) && port != nil
		if serves && !portFreed(ctx, *port) {
			return &DeployError{fmt.Sprintf("Port %d is in use by another program on this computer. Stop that program, or give this app another port in its settings.", *port)}
		}
		if err := r.setState(d, "starting", nil); err != nil {
			return err
		}
		if err := r.Driver.Start(c, launch); err != nil {
			return err
		}
		timeout := r.StartWait
		if plan.StartTimeoutSeconds != nil {
			timeout = time.Duration(*plan.StartTimeoutSeconds) * time.Second
		}
		waitPort := 0
		if serves {
			waitPort = *port
		}
		outcome := WaitUntilReady(ctx, waitPort, func() bool {
			st, err := r.Driver.Status(s.ID)
			return err == nil && (st == "running" || st == "starting")
		}, timeout, r.SettleWait)
		if outcome == Cancelled {
			return ctx.Err()
		}
		if outcome != Ready {
			_ = r.Driver.Stop(s.ID, 2*time.Second)
			if outcome == Exited {
				return &DeployError{"The app stopped right after starting. The logs show why."}
			}
			return &DeployError{fmt.Sprintf(`The app didn't start answering on port %d within %ds. Make sure it listens on the PORT setting (or ${PORT} in its start command). If it just needs longer, raise "Time to start" in its commands.`, *port, int(timeout.Seconds()))}
		}
		if err := r.setState(d, "running", nil); err != nil {
			return err
		}
		if serves {
			log.System(fmt.Sprintf("Running at http://127.0.0.1:%d", *port))
		} else {
			log.System("Running")
		}
		return nil
	}()
	if err == nil {
		return
	}
	if ctx.Err() != nil {
		log.System("Cancelled")
		_ = r.setState(d, "superseded", finished(""))
		return
	}
	message := err.Error()
	var de *DeployError
	if !errors.As(err, &de) {
		message = strings.TrimSuffix(message, ".") + ". The logs show what went wrong."
	}
	log.System("Deployment failed: " + message)
	_ = r.setState(d, "failed", finished(message))
}

func portFreed(ctx context.Context, port int) bool {
	for i := 0; i < 20 && ctx.Err() == nil; i++ {
		if IsPortFree(port) {
			return true
		}
		time.Sleep(250 * time.Millisecond)
	}
	return false
}

func (r *Runner) retirePrevious(s *db.ServiceRow, current *db.DeploymentRow, log *logs.Writer) {
	status, err := r.Driver.Status(s.ID)
	if err != nil || (status != "stopped" && status != "crashed") {
		if err == nil {
			log.System("Stopping the previous version")
		}
		_ = r.Driver.Stop(s.ID, stopGrace)
	}
	live, err := db.DeploymentsInState(context.Background(), r.DB, s.WorkspaceID, []string{"running", "crashed"})
	if err != nil {
		return
	}
	for i := range live {
		if live[i].ServiceID == s.ID && live[i].ID != current.ID {
			_ = r.setState(&live[i], "superseded", finished(""))
		}
	}
}
