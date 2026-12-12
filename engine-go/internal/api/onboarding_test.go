package api

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/gitcli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/onboarding"
)

func TestOnboardingClonesTheExamplesAndKeepsProgressPerPerson(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git isn't installed")
	}
	// A local stand-in for the examples repository.
	source := t.TempDir()
	page := filepath.Join(source, "static", "plain-html")
	_ = os.MkdirAll(page, 0o755)
	_ = os.WriteFile(filepath.Join(page, "index.html"), []byte("<h1>hi</h1>"), 0o644)
	for _, args := range [][]string{{"init", "-q"}, {"add", "."}, {"-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "examples"}} {
		cmd := exec.Command("git", args...)
		cmd.Dir = source
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatal(string(out))
		}
	}

	s := newServer(t)
	home := t.TempDir()
	s.Onboarding = &onboarding.Service{DB: s.Projects.DB, Projects: s.Projects, Home: home, Repo: source,
		Git: gitcli.System(os.Environ)}
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)

	if c := do(t, h, "GET", "/onboarding", "", token); c.body["done"] != false || c.body["projectId"] != nil {
		t.Fatal(c)
	}
	if c := do(t, h, "POST", "/onboarding/start", `{"example":"nope/nope"}`, token); c.status != 400 {
		t.Fatal(c)
	}
	started := do(t, h, "POST", "/onboarding/start", `{"example":"static/plain-html"}`, token)
	id, _ := started.body["projectId"].(string)
	if started.status != 200 || id == "" {
		t.Fatal(started)
	}
	project := do(t, h, "GET", "/projects/"+id, "", token)
	if project.body["name"] != "A web page" {
		t.Fatal(project)
	}
	if _, err := os.Stat(filepath.Join(home, "SelfHost Apps", "selfhost-examples", "static", "plain-html", "index.html")); err != nil {
		t.Fatal(err)
	}
	// A second start pulls instead of cloning.
	if c := do(t, h, "POST", "/onboarding/start", `{"example":"static/plain-html"}`, token); c.status != 200 {
		t.Fatal(c)
	}
	done := do(t, h, "POST", "/onboarding/complete", "", token)
	if done.body["done"] != true || done.body["projectId"] == nil {
		t.Fatal(done)
	}
}
