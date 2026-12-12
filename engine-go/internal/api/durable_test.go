package api

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/jobs"
)

// TestHelperBuildStep is a build step: the first run hangs (until the engine stops), later
// runs finish at once.
func TestHelperBuildStep(t *testing.T) {
	marker := os.Getenv("SELFHOST_TEST_BUILD_MARKER")
	if marker == "" {
		t.Skip("a helper process")
	}
	if _, err := os.Stat(marker); err != nil {
		_ = os.WriteFile(marker, nil, 0o644)
		time.Sleep(time.Minute)
	}
}

// A deployment the engine's stop interrupts starts over when the engine is back (ADR-0023).
func TestDeploymentsSurviveARestart(t *testing.T) {
	s := newServer(t)
	runner := s.Projects.Runner
	queue := &jobs.Queue{DB: s.Projects.DB, Poll: 50 * time.Millisecond}
	runner.Jobs = queue
	runner.RegisterJobs()
	if err := queue.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	local := s.Handler(Local)
	token := owner(t, local)

	self, _ := os.Executable()
	folder := t.TempDir()
	marker := filepath.Join(t.TempDir(), "built")
	plan := fmt.Sprintf(`{"detector":"custom","confidence":1,"install":[],"build":[{"command":%q,"args":["-test.run=^TestHelperBuildStep$"]}],
		"start":{"command":"x","args":[]},"workdir":".","ports":[],"env":[],"notes":[]}`, self)
	project := do(t, local, "POST", "/projects", fmt.Sprintf(`{"name":"Durable","path":%q,"plan":%s,"env":[{"key":"SELFHOST_TEST_BUILD_MARKER","value":%q,"secret":false}]}`,
		folder, plan, marker), token)
	if project.status != 200 {
		t.Fatal(project)
	}
	id := project.body["id"].(string)
	svc := project.body["services"].([]any)[0].(map[string]any)["id"].(string)
	waitFor := func(what string, ok func() bool) {
		t.Helper()
		for deadline := time.Now().Add(30 * time.Second); !ok(); time.Sleep(50 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatal("timed out waiting for", what)
			}
		}
	}
	waitFor("the build step", func() bool { _, err := os.Stat(marker); return err == nil })
	if state, _ := latestState(t, local, token, id); state != "building" {
		t.Fatal(state)
	}
	if !runner.Busy()[svc] {
		t.Fatal("not busy while building")
	}

	// The engine stops mid-build: the deployment stays in progress.
	queue.Stop(5 * time.Second)
	if state, _ := latestState(t, local, token, id); state != "building" {
		t.Fatal("interrupted deployment:", state)
	}

	// Back: reconciling leaves it to its job, which runs it again from the start.
	next := &jobs.Queue{DB: s.Projects.DB, Poll: 50 * time.Millisecond}
	runner.Jobs = next
	runner.RegisterJobs()
	if err := runner.Reconcile(s.Auth.WorkspaceID); err != nil {
		t.Fatal(err)
	}
	if state, _ := latestState(t, local, token, id); state != "building" {
		t.Fatal("reconcile failed the resuming deployment:", state)
	}
	if err := next.Start(context.Background()); err != nil {
		t.Fatal(err)
	}
	defer next.Stop(5 * time.Second)
	var latest map[string]any
	waitFor("the resumed deployment to end", func() bool {
		var state string
		state, latest = latestState(t, local, token, id)
		return state == "failed" || state == "running"
	})
	logs := fmt.Sprint(do(t, local, "GET", "/services/"+svc+"/logs?limit=200", "", token).body)
	if !strings.Contains(logs, "Paused: the engine is stopping") || !strings.Contains(logs, "starts over: the engine restarted") {
		t.Fatal(logs)
	}
	// Past the build, it got as far as starting (no supervisor runs in this test).
	if strings.Contains(fmt.Sprint(latest), "restarted while this deployment") {
		t.Fatal(latest)
	}
}
