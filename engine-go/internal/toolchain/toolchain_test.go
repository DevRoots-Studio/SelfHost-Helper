package toolchain

import (
	"context"
	"os/exec"
	"testing"
)

func TestParseVersion(t *testing.T) {
	for in, want := range map[string]string{"git version 2.47.1.windows.1": "2.47.1", "v24.11.0\n": "24.11.0", "Docker version 27.3, build x": "27.3", "none": ""} {
		if got := ParseVersion(in); got != want {
			t.Errorf("%q: %q", in, got)
		}
	}
}

func TestFeatureStates(t *testing.T) {
	caps := map[string]Capability{
		"git":    {ID: "git", State: "available"},
		"docker": {ID: "docker", State: "available"},
		"docker.engine": {ID: "docker.engine", State: "missing",
			Fixes: []Fix{{Kind: "start-service", Service: "docker"}}},
		"gh.authenticated": {ID: "gh.authenticated", State: "missing", Fixes: []Fix{{Kind: "sign-in", Provider: "github"}}},
		"runtime.node":     {ID: "runtime.node", State: "missing"},
	}
	got := map[string]Feature{}
	for _, f := range features {
		got[f.id] = featureStatus(f, caps)
	}
	if got["git"].State != "ready" || got["github"].State != "degraded" || got["docker"].State != "unavailable" ||
		got["apps.node"].State != "ready" || got["search"].State != "degraded" {
		t.Fatalf("%+v", got)
	}
	if d := got["docker"]; len(d.Missing) != 1 || d.Missing[0] != "docker.engine" || d.Fixes[0].Service != "docker" {
		t.Fatalf("%+v", d)
	}
}

func TestRefreshFindsGit(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git isn't installed")
	}
	s := &Service{DataDir: t.TempDir()}
	tc := s.Get(context.Background())
	if tc.CheckedAt == nil || len(tc.Features) != len(features) {
		t.Fatalf("%+v", tc)
	}
	for _, c := range tc.Capabilities {
		if c.ID == "git" {
			if c.State != "available" || c.Version == "" || c.Source != "system" || c.Path == "" {
				t.Fatalf("%+v", c)
			}
			return
		}
	}
	t.Fatal("git wasn't checked")
}
