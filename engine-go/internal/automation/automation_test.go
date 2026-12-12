package automation

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/auth"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/detect"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/gitcli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/jobs"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
)

// deployer records deployments instead of running them.
type deployer struct {
	mu   sync.Mutex
	db   *db.DB
	done []string // trigger@commit
}

func (d *deployer) DeployRevision(s *db.ServiceRow, trigger, userID string, revision *contract.CommitRef) (*db.DeploymentRow, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	commit := ""
	if revision != nil {
		commit = revision.Commit
	}
	d.done = append(d.done, trigger+"@"+commit)
	row := db.DeploymentRow{ID: "d" + string(rune('0'+len(d.done))), WorkspaceID: s.WorkspaceID, ServiceID: s.ID,
		Number: len(d.done), Trigger: trigger, Revision: revision, Plan: *s.Plan, State: "running", CreatedAt: time.Now().UnixMilli()}
	return &row, db.InsertDeployment(context.Background(), d.db, row)
}

func (d *deployer) list() []string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return append([]string(nil), d.done...)
}

func git(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=T", "GIT_AUTHOR_EMAIL=t@example.com", "GIT_COMMITTER_NAME=T",
		"GIT_COMMITTER_EMAIL=t@example.com", "GIT_CONFIG_NOSYSTEM=1", "HOME="+dir)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

func push(t *testing.T, other, file, text, subject string) string {
	t.Helper()
	_ = os.WriteFile(filepath.Join(other, file), []byte(text), 0o644)
	git(t, other, "add", "-A")
	git(t, other, "commit", "-q", "-m", subject)
	git(t, other, "push", "-q", "origin", "main")
	return git(t, other, "rev-parse", "HEAD")
}

func TestPushToDeploySchedulesAndWebhooks(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is missing")
	}
	root := t.TempDir()
	remote, app, other := filepath.Join(root, "remote.git"), filepath.Join(root, "app"), filepath.Join(root, "other")
	git(t, root, "init", "-q", "--bare", "-b", "main", remote)
	git(t, root, "clone", "-q", remote, other)
	git(t, other, "checkout", "-q", "-b", "main")
	push(t, other, "index.html", "v1", "first")
	git(t, root, "clone", "-q", remote, app)

	database, err := db.Open(filepath.Join(root, "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	a := auth.New(database, root, func(string) {})
	if err := a.Init(context.Background()); err != nil {
		t.Fatal(err)
	}
	box, _ := secretbox.New(make([]byte, 32))
	ctx := context.Background()
	caller := projects.Caller{WorkspaceID: a.WorkspaceID, UserID: "", Permissions: contract.AllPermissions}
	found, _ := detect.Folder(app)
	no := false
	// No supervisor runs: statuses are "unknown", as when it can't be reached.
	link := supervisor.NewLink(supervisor.Launch{PipePath: filepath.Join(root, "none.sock"), Command: filepath.Join(root, "missing")}, nil)
	runner := &projects.Runner{DB: database, Driver: &native.Driver{Supervisor: link, Self: []string{"x"}}, Secrets: box, LogsDir: root}
	ps := &projects.Service{DB: database, Runner: runner, Secrets: box, Ports: projects.DefaultPorts}
	project, err := ps.Create(ctx, caller, projects.CreateInput{Name: "App", Path: app, Plan: found.Plan, Deploy: &no})
	if err != nil {
		t.Fatal(err)
	}
	id := project.Services[0].ID
	runs := &deployer{db: database}
	queue := &jobs.Queue{DB: database, Poll: 20 * time.Millisecond}
	svc := &Service{DB: database, Runner: runs, Secrets: box, Remote: &Remote{Git: gitcli.System(os.Environ)}, Jobs: queue}
	if err := svc.Start(ctx, a.WorkspaceID); err != nil {
		t.Fatal(err)
	}
	defer svc.Stop()

	// Notify: a new commit waits, then is pulled when someone deploys it.
	got, err := svc.SetGit(ctx, caller, id, "notify", nil, 5)
	if err != nil || got.Git.Tracking == nil || *got.Git.Tracking != "origin/main" || got.Git.NextCheckAt == nil {
		t.Fatalf("%+v %v", got, err)
	}
	second := push(t, other, "index.html", "v2", "second")
	got, err = svc.Check(ctx, caller, id)
	if err != nil || got.Git.Pending == nil || got.Git.Pending.Count != 1 || got.Git.Pending.Latest.Subject != "second" {
		t.Fatalf("%+v %v", got.Git, err)
	}
	if _, err := svc.DeployPending(ctx, caller, id); err != nil {
		t.Fatal(err)
	}
	if git(t, app, "rev-parse", "HEAD") != second || runs.list()[0] != "git@"+second {
		t.Fatal(runs.list())
	}

	// Deploy: a new commit is pulled and deployed by itself.
	if _, err := svc.SetGit(ctx, caller, id, "deploy", nil, 5); err != nil {
		t.Fatal(err)
	}
	third := push(t, other, "index.html", "v3", "third")
	got, _ = svc.Check(ctx, caller, id)
	if git(t, app, "rev-parse", "HEAD") != third || len(runs.list()) != 2 || runs.list()[1] != "git@"+third || got.Git.Error != nil {
		t.Fatalf("%v %+v", runs.list(), got.Git)
	}

	// Never over uncommitted changes.
	_ = os.WriteFile(filepath.Join(app, "index.html"), []byte("local edit"), 0o644)
	push(t, other, "index.html", "v4", "fourth")
	got, _ = svc.Check(ctx, caller, id)
	if got.Git.Error == nil || !strings.Contains(*got.Git.Error, "a changed file that isn't committed") || len(runs.list()) != 2 {
		t.Fatalf("%+v", got.Git)
	}
	git(t, app, "checkout", "--", "index.html")

	// A webhook: its secret once, deliveries checked against it.
	hooked, secret, err := svc.SetWebhook(ctx, caller, id, "create")
	if err != nil || secret == nil || hooked.Git.Webhook == nil {
		t.Fatal(hooked, err)
	}
	hookID := strings.TrimPrefix(hooked.Git.Webhook.Path, "/hooks/")
	body := []byte(`{"ref":"refs/heads/main"}`)
	mac := hmac.New(sha256.New, []byte(*secret))
	mac.Write(body)
	signed := map[string]string{"x-github-event": "push", "x-hub-signature-256": "sha256=" + hex.EncodeToString(mac.Sum(nil))}
	if v, found, err := svc.Deliver(ctx, hookID, signed, body); err != nil || !found || v.Kind != "push" {
		t.Fatal(v, found, err)
	}
	if v, _, _ := svc.Deliver(ctx, hookID, map[string]string{"x-hub-signature-256": "sha256=00"}, body); v.Kind != "unauthorized" {
		t.Fatal(v)
	}
	if _, found, _ := svc.Deliver(ctx, "nope", signed, body); found {
		t.Fatal("found a webhook that isn't there")
	}
	// The push makes it look now: the fourth commit is pulled and deployed.
	for end := time.Now().Add(20 * time.Second); len(runs.list()) < 3; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("the webhook's check never deployed", runs.list())
		}
	}

	// A schedule: its next run is a queued job; running it redeploys and queues the one after.
	at := "03:30"
	got, err = svc.SetSchedule(ctx, caller, id, &Schedule{Kind: "daily", Time: &at})
	if err != nil || got.Schedule.NextRunAt == nil {
		t.Fatal(got, err)
	}
	open, _ := queue.Open(ctx, scheduleKey(id), ScheduleJob)
	if len(open) != 1 || open[0].RunAfter != *got.Schedule.NextRunAt {
		t.Fatal(open)
	}
	if err := svc.runSchedule(ctx, a.WorkspaceID, schedulePayload{id, *got.Schedule.NextRunAt}); err != nil {
		t.Fatal(err)
	}
	if list := runs.list(); list[len(list)-1] != "schedule@" {
		t.Fatal(list)
	}
	after, _ := svc.Get(ctx, caller, id)
	// The next run is counted from when it ran (here, early), and queued as a new job.
	requeued, _ := queue.Open(ctx, scheduleKey(id), ScheduleJob)
	if after.Schedule.LastRunAt == nil || after.Schedule.NextRunAt == nil || len(requeued) != 2 || requeued[1].RunAfter != *after.Schedule.NextRunAt {
		t.Fatalf("%+v %v", after.Schedule, requeued)
	}
	never := "0 0 30 2 *"
	if _, err := svc.SetSchedule(ctx, caller, id, &Schedule{Kind: "cron", Expression: &never}); err == nil || !strings.Contains(err.Error(), "never runs") {
		t.Fatal(err)
	}
}
