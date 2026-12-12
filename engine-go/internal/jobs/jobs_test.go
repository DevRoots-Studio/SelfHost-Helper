package jobs

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
)

func newQueue(t *testing.T) *Queue {
	database, err := db.Open(filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	return &Queue{DB: database, Poll: 20 * time.Millisecond}
}

func state(t *testing.T, q *Queue, id string) Job {
	t.Helper()
	jobs, err := scan(q.DB.QueryContext(context.Background(), `SELECT `+cols+` FROM jobs WHERE id = ?`, id))
	if err != nil || len(jobs) != 1 {
		t.Fatal(jobs, err)
	}
	return jobs[0]
}

func until(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); !ok(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("never: " + what)
		}
	}
}

func TestRunsRetriesAndKeepsKeysInOrder(t *testing.T) {
	q := newQueue(t)
	ctx := context.Background()
	var mu sync.Mutex
	var order []string
	var inKey atomic.Int32
	q.Register("work", Handler{Run: func(ctx context.Context, j Job) error {
		if inKey.Add(1) > 1 {
			t.Error("two jobs of one key ran at once")
		}
		defer inKey.Add(-1)
		time.Sleep(30 * time.Millisecond)
		mu.Lock()
		order = append(order, string(j.Payload))
		mu.Unlock()
		return nil
	}})
	attempts := 0
	q.Register("flaky", Handler{MaxAttempts: 2, Run: func(context.Context, Job) error {
		attempts++
		return errors.New("nope")
	}})
	if err := q.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer q.Stop(time.Second)
	a, _ := q.Enqueue(ctx, nil, "work", 1, Options{WorkspaceID: "ws", Key: "svc"})
	b, _ := q.Enqueue(ctx, nil, "work", 2, Options{WorkspaceID: "ws", Key: "svc"})
	f, _ := q.Enqueue(ctx, nil, "flaky", nil, Options{WorkspaceID: "ws"})
	until(t, "the keyed jobs succeeded", func() bool { return state(t, q, b.ID).State == "succeeded" })
	if state(t, q, a.ID).State != "succeeded" || order[0] != "1" || order[1] != "2" {
		t.Fatal(order)
	}
	// Retried after a 2 s wait, then failed with the error.
	until(t, "the flaky job failed", func() bool { return state(t, q, f.ID).State == "failed" })
	if j := state(t, q, f.ID); attempts != 2 || j.Attempts != 2 || *j.Error != "nope" {
		t.Fatal(attempts, j)
	}
}

func TestCancelsAndRecoversInterruptedJobs(t *testing.T) {
	q := newQueue(t)
	ctx := context.Background()
	started := make(chan struct{}, 4)
	block := Handler{Run: func(ctx context.Context, _ Job) error {
		started <- struct{}{}
		<-ctx.Done()
		return ctx.Err()
	}}
	var ended []string
	q.Register("block", block)
	q.Register("redo", Handler{OnInterrupted: "retry", Run: block.Run})
	q.Register("later", Handler{Run: block.Run, Ended: func(j Job, outcome, _ string) { ended = append(ended, outcome) }})
	_ = q.Start(ctx)
	// A queued job never starts; a running one is stopped.
	later, _ := q.Enqueue(ctx, nil, "later", nil, Options{WorkspaceID: "ws", Key: "k", RunAfter: time.Now().Add(time.Hour).UnixMilli()})
	if err := q.CancelKey(ctx, "k", "later"); err != nil || state(t, q, later.ID).State != "cancelled" || len(ended) != 1 {
		t.Fatal(err, ended)
	}
	run, _ := q.Enqueue(ctx, nil, "block", nil, Options{WorkspaceID: "ws"})
	<-started
	_ = q.Cancel(ctx, run.ID)
	if state(t, q, run.ID).State != "cancelled" {
		t.Fatal(state(t, q, run.ID))
	}
	// Stopping interrupts: "retry" jobs are queued again, others fail.
	redo, _ := q.Enqueue(ctx, nil, "redo", nil, Options{WorkspaceID: "ws"})
	gone, _ := q.Enqueue(ctx, nil, "block", nil, Options{WorkspaceID: "ws"})
	<-started
	<-started
	q.Stop(50 * time.Millisecond)
	if state(t, q, redo.ID).State != "queued" || state(t, q, gone.ID).State != "failed" || *state(t, q, gone.ID).Error != interrupted {
		t.Fatal(state(t, q, redo.ID), state(t, q, gone.ID))
	}
	// A job left running by a crash is recovered on start.
	_, _ = q.DB.ExecContext(ctx, `UPDATE jobs SET state = 'running' WHERE id = ?`, redo.ID)
	q2 := &Queue{DB: q.DB, Poll: 20 * time.Millisecond}
	q2.Register("redo", Handler{OnInterrupted: "retry", Run: func(context.Context, Job) error { return nil }})
	_ = q2.Start(ctx)
	defer q2.Stop(time.Second)
	until(t, "the recovered job ran", func() bool { return state(t, q2, redo.ID).State == "succeeded" })
}
