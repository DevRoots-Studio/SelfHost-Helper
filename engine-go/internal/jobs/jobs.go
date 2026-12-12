// Package jobs is durable background work in the database (ADR-0023), on the same `jobs` table
// as the TypeScript engine: a worker leases a queued job by flipping it to running, honouring
// global, per-type and per-key limits; after a restart, jobs left running are re-queued or
// failed according to their handler.
package jobs

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
)

// Job is a row of the jobs table.
type Job struct {
	ID, WorkspaceID, Type string
	Key                   *string
	Payload               json.RawMessage
	State                 string // queued | running | succeeded | failed | cancelled
	Attempts, MaxAttempts int
	Progress              json.RawMessage
	Error                 *string
	RunAfter              int64
	LeaseUntil            *int64
	CreatedAt             int64
	StartedAt, FinishedAt *int64
}

// Handler runs one type of job.
type Handler struct {
	Run func(ctx context.Context, job Job) error
	// Jobs of this type running at once (default 2).
	Concurrency int
	// Runs after a failure, up to this many in total (default 1 = no retry).
	MaxAttempts int
	// "retry" runs a job interrupted by a stop again from the start; else it fails.
	OnInterrupted string
	// Ended is told when the queue ended a job without Run finishing it.
	Ended func(job Job, outcome, message string)
}

// Errors a job's context is cancelled with.
var (
	ErrCancelled   = errors.New("cancelled")
	ErrInterrupted = errors.New(interrupted)
)

const (
	interrupted      = "The engine stopped while this was running."
	maxInterruptions = 3 // a job that keeps taking the engine down isn't retried forever
)

// Queue runs jobs.
type Queue struct {
	DB     *db.DB
	Events *events.Bus
	Log    func(string)
	// Jobs running at once across all types (default 4).
	Concurrency int
	Poll        time.Duration // default 1 s
	Lease       time.Duration // default 30 s
	Retain      time.Duration // default 7 days

	mu       sync.Mutex
	handlers map[string]Handler
	running  map[string]*running
	started  bool
	stopping bool
	kick     chan struct{}
	stopped  chan struct{}
	wg       sync.WaitGroup
}

type running struct {
	job    Job
	cancel context.CancelCauseFunc
	done   chan struct{}
}

func (q *Queue) init() {
	if q.handlers == nil {
		q.handlers = map[string]Handler{}
		q.running = map[string]*running{}
		q.kick = make(chan struct{}, 1)
	}
}

func (q *Queue) warn(err error) {
	if q.Log != nil && err != nil {
		q.Log("Jobs: " + err.Error())
	}
}

func or[T comparable](v, def T) T {
	var zero T
	if v == zero {
		return def
	}
	return v
}

func now() int64 { return time.Now().UnixMilli() }

// Register adds a job type (before Start).
func (q *Queue) Register(kind string, h Handler) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.init()
	q.handlers[kind] = h
}

// Options are where and when a job runs.
type Options struct {
	WorkspaceID string
	// Jobs sharing a key run one at a time, in order.
	Key string
	// Not before this time (epoch ms; 0 = now).
	RunAfter int64
}

const cols = `id, workspace_id, type, key, payload, state, attempts, max_attempts, progress, error, run_after, lease_until, created_at, started_at, finished_at`

// Enqueue queues a job, inside q's transaction when it is one (call Kick after it commits).
func (q *Queue) Enqueue(ctx context.Context, x db.Querier, kind string, payload any, o Options) (Job, error) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return Job{}, err
	}
	q.mu.Lock()
	q.init()
	maxAttempts := or(q.handlers[kind].MaxAttempts, 1)
	q.mu.Unlock()
	t := now()
	j := Job{ID: ids.UUIDv7(), WorkspaceID: o.WorkspaceID, Type: kind, Payload: raw, State: "queued",
		MaxAttempts: maxAttempts, RunAfter: or(o.RunAfter, t), CreatedAt: t}
	if o.Key != "" {
		j.Key = &o.Key
	}
	if x == nil {
		x = q.DB
	}
	if _, err := x.ExecContext(ctx, `INSERT INTO jobs (`+cols+`) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, ?, NULL, NULL)`,
		j.ID, j.WorkspaceID, j.Type, j.Key, string(j.Payload), j.State, 0, j.MaxAttempts, j.RunAfter, j.CreatedAt); err != nil {
		return Job{}, err
	}
	q.emit(j)
	if _, isTx := x.(*sql.Tx); !isTx {
		q.Kick()
	}
	return j, nil
}

// Kick looks for due jobs now.
func (q *Queue) Kick() {
	q.mu.Lock()
	q.init()
	k := q.kick
	q.mu.Unlock()
	select {
	case k <- struct{}{}:
	default:
	}
}

func scan(rows *sql.Rows, err error) ([]Job, error) {
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Job
	for rows.Next() {
		var j Job
		var key, progress, errText sql.NullString
		var payload string
		var lease, started, finished sql.NullInt64
		if err := rows.Scan(&j.ID, &j.WorkspaceID, &j.Type, &key, &payload, &j.State, &j.Attempts, &j.MaxAttempts,
			&progress, &errText, &j.RunAfter, &lease, &j.CreatedAt, &started, &finished); err != nil {
			return nil, err
		}
		j.Payload = json.RawMessage(payload)
		if key.Valid {
			j.Key = &key.String
		}
		if progress.Valid {
			j.Progress = json.RawMessage(progress.String)
		}
		if errText.Valid {
			j.Error = &errText.String
		}
		if lease.Valid {
			j.LeaseUntil = &lease.Int64
		}
		if started.Valid {
			j.StartedAt = &started.Int64
		}
		if finished.Valid {
			j.FinishedAt = &finished.Int64
		}
		out = append(out, j)
	}
	return out, rows.Err()
}

// Open is the unfinished jobs with this key (and type, when given).
func (q *Queue) Open(ctx context.Context, key, kind string) ([]Job, error) {
	query := `SELECT ` + cols + ` FROM jobs WHERE key = ? AND state NOT IN ('succeeded', 'failed', 'cancelled')`
	args := []any{key}
	if kind != "" {
		query += ` AND type = ?`
		args = append(args, kind)
	}
	return scan(q.DB.QueryContext(ctx, query+` ORDER BY created_at`, args...))
}

// OpenKeys is the keys of a type's unfinished jobs.
func (q *Queue) OpenKeys(ctx context.Context, kind string) (map[string]bool, error) {
	rows, err := q.DB.QueryContext(ctx, `SELECT DISTINCT key FROM jobs WHERE type = ? AND key IS NOT NULL AND state NOT IN ('succeeded', 'failed', 'cancelled')`, kind)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		out[key] = true
	}
	return out, rows.Err()
}

// Cancel cancels a job: a queued one never starts, a running one is stopped and awaited.
func (q *Queue) Cancel(ctx context.Context, id string) error {
	q.mu.Lock()
	r := q.running[id]
	q.mu.Unlock()
	if r != nil {
		r.cancel(ErrCancelled)
		<-r.done
		return nil
	}
	jobs, err := scan(q.DB.QueryContext(ctx, `SELECT `+cols+` FROM jobs WHERE id = ?`, id))
	if err != nil || len(jobs) == 0 || jobs[0].State != "queued" {
		return err
	}
	j := jobs[0]
	q.finish(&j, "cancelled", nil)
	q.ended(j, "cancelled", "Cancelled")
	return nil
}

// CancelKey cancels every unfinished job with this key (and type).
func (q *Queue) CancelKey(ctx context.Context, key, kind string) error {
	open, err := q.Open(ctx, key, kind)
	for _, j := range open {
		if err := q.Cancel(ctx, j.ID); err != nil {
			return err
		}
	}
	return err
}

// Start recovers jobs interrupted by the last stop, then works until Stop.
func (q *Queue) Start(ctx context.Context) error {
	q.mu.Lock()
	q.init()
	if q.started {
		q.mu.Unlock()
		return nil
	}
	q.started, q.stopping = true, false
	q.stopped = make(chan struct{})
	q.mu.Unlock()
	// The data folder's lock means no other engine holds these: every running job is orphaned.
	orphans, err := scan(q.DB.QueryContext(ctx, `SELECT `+cols+` FROM jobs WHERE state = 'running' ORDER BY created_at`))
	if err != nil {
		return err
	}
	for i := range orphans {
		q.mu.Lock()
		h, ok := q.handlers[orphans[i].Type]
		q.mu.Unlock()
		q.interrupted(&orphans[i], h, ok)
	}
	if _, err := q.DB.ExecContext(ctx, `DELETE FROM jobs WHERE state IN ('succeeded', 'failed', 'cancelled')
		AND finished_at IS NOT NULL AND finished_at < ?`, now()-or(q.Retain, 7*24*time.Hour).Milliseconds()); err != nil {
		return err
	}
	q.wg.Add(1)
	go q.loop()
	return nil
}

func (q *Queue) loop() {
	defer q.wg.Done()
	for {
		q.tick()
		timer := time.NewTimer(or(q.Poll, time.Second))
		select {
		case <-q.stopped:
			timer.Stop()
			return
		case <-q.kick:
			timer.Stop()
		case <-timer.C:
		}
	}
}

// Stop stops leasing jobs; running ones get grace to finish, then are stopped and handled as
// interrupted (re-queued or failed), so nothing is left half-way.
func (q *Queue) Stop(grace time.Duration) {
	q.mu.Lock()
	if !q.started || q.stopping {
		q.mu.Unlock()
		return
	}
	q.stopping = true
	close(q.stopped)
	q.mu.Unlock()
	q.wg.Wait()
	all := func() []*running {
		q.mu.Lock()
		defer q.mu.Unlock()
		out := make([]*running, 0, len(q.running))
		for _, r := range q.running {
			out = append(out, r)
		}
		return out
	}
	deadline := time.After(grace)
	for _, r := range all() {
		select {
		case <-r.done:
		case <-deadline:
			for _, r := range all() {
				r.cancel(ErrInterrupted)
			}
			for _, r := range all() {
				<-r.done
			}
		}
	}
	q.mu.Lock()
	q.started = false
	q.mu.Unlock()
}

func (q *Queue) tick() {
	ctx := context.Background()
	q.mu.Lock()
	free := or(q.Concurrency, 4) - len(q.running)
	q.mu.Unlock()
	if free <= 0 {
		return
	}
	due, err := scan(q.DB.QueryContext(ctx, `SELECT `+cols+` FROM jobs WHERE state = 'queued' AND run_after <= ?
		ORDER BY run_after, created_at LIMIT 100`, now()))
	if err != nil {
		q.warn(err)
		return
	}
	started := 0
	for _, j := range due {
		q.mu.Lock()
		h, ok := q.handlers[j.Type]
		busy, ofType := false, 0
		for _, r := range q.running {
			if j.Key != nil && r.job.Key != nil && *r.job.Key == *j.Key {
				busy = true
			}
			if r.job.Type == j.Type {
				ofType++
			}
		}
		stopping := q.stopping
		q.mu.Unlock()
		if started >= free || stopping {
			return
		}
		// A type registered later (or by a newer engine) stays queued.
		if !ok || busy || ofType >= or(h.Concurrency, 2) {
			continue
		}
		claimed, err := q.claim(ctx, j)
		if err != nil {
			q.warn(err)
			continue
		}
		if claimed == nil {
			continue
		}
		started++
		q.launch(*claimed, h)
	}
}

func (q *Queue) claim(ctx context.Context, j Job) (*Job, error) {
	t := now()
	lease := t + or(q.Lease, 30*time.Second).Milliseconds()
	res, err := q.DB.ExecContext(ctx, `UPDATE jobs SET state = 'running', attempts = attempts + 1, started_at = ?, lease_until = ?
		WHERE id = ? AND state = 'queued'`, t, lease, j.ID)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, nil
	}
	j.State, j.Attempts, j.StartedAt, j.LeaseUntil = "running", j.Attempts+1, &t, &lease
	q.emit(j)
	return &j, nil
}

func (q *Queue) launch(j Job, h Handler) {
	ctx, cancel := context.WithCancelCause(context.Background())
	r := &running{job: j, cancel: cancel, done: make(chan struct{})}
	q.mu.Lock()
	q.running[j.ID] = r
	q.mu.Unlock()
	leaseEvery := or(q.Lease, 30*time.Second)
	go func() {
		renew := time.NewTicker(leaseEvery / 2)
		finished := make(chan error, 1)
		go func() {
			defer func() {
				if p := recover(); p != nil {
					finished <- fmt.Errorf("%v", p)
				}
			}()
			finished <- h.Run(ctx, j)
		}()
		var err error
	wait:
		for {
			select {
			case err = <-finished:
				break wait
			case <-renew.C:
				_, e := q.DB.ExecContext(context.Background(), `UPDATE jobs SET lease_until = ? WHERE id = ?`, now()+leaseEvery.Milliseconds(), j.ID)
				q.warn(e)
			}
		}
		renew.Stop()
		if err == nil && ctx.Err() != nil {
			err = context.Cause(ctx)
		}
		if err == nil {
			q.finish(&j, "succeeded", nil)
		} else {
			q.settleFailure(&j, h, context.Cause(ctx), err)
		}
		cancel(nil)
		q.mu.Lock()
		delete(q.running, j.ID)
		q.mu.Unlock()
		close(r.done)
		q.Kick()
	}()
}

func (q *Queue) settleFailure(j *Job, h Handler, cause, err error) {
	switch {
	case errors.Is(cause, ErrCancelled):
		q.finish(j, "cancelled", nil)
		return
	case errors.Is(cause, ErrInterrupted):
		q.interrupted(j, h, true)
		return
	}
	msg := err.Error()
	if j.Attempts < j.MaxAttempts {
		delay := time.Duration(min(60_000, 1000<<j.Attempts)) * time.Millisecond
		q.update(j, "queued", &msg, now()+delay.Milliseconds(), false)
		return
	}
	q.finish(j, "failed", &msg)
}

func (q *Queue) interrupted(j *Job, h Handler, known bool) {
	if known && h.OnInterrupted == "retry" && j.Attempts < j.MaxAttempts+maxInterruptions {
		q.update(j, "queued", j.Error, now(), false)
		return
	}
	msg := interrupted
	q.finish(j, "failed", &msg)
	q.ended(*j, "failed", interrupted)
}

func (q *Queue) ended(j Job, outcome, message string) {
	q.mu.Lock()
	h := q.handlers[j.Type]
	q.mu.Unlock()
	if h.Ended != nil {
		h.Ended(j, outcome, message)
	}
}

func (q *Queue) finish(j *Job, state string, errText *string) {
	q.update(j, state, errText, j.RunAfter, true)
}

func (q *Queue) update(j *Job, state string, errText *string, runAfter int64, done bool) {
	j.State, j.Error, j.RunAfter, j.LeaseUntil = state, errText, runAfter, nil
	if done {
		t := now()
		j.FinishedAt = &t
	}
	_, err := q.DB.ExecContext(context.Background(), `UPDATE jobs SET state = ?, error = ?, run_after = ?, lease_until = NULL, finished_at = ? WHERE id = ?`,
		j.State, j.Error, j.RunAfter, j.FinishedAt, j.ID)
	q.warn(err)
	q.emit(*j)
}

func (q *Queue) emit(j Job) {
	if q.Events == nil {
		return
	}
	var progress any
	if j.Progress != nil {
		progress = j.Progress
	}
	q.Events.Emit("job.updated", j.WorkspaceID, map[string]any{"jobId": j.ID, "jobType": j.Type, "key": j.Key,
		"state": j.State, "progress": progress, "error": j.Error})
}
