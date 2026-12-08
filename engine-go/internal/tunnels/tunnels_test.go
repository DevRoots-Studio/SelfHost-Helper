package tunnels

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
)

// The test binary stands in for cloudflared.
func TestMain(m *testing.M) {
	if os.Getenv("TUNNELS_FAKE") == "1" {
		args := strings.Join(os.Args[1:], " ")
		switch {
		case strings.Contains(args, "--version"):
			fmt.Println("cloudflared version 2026.1.0")
		case strings.Contains(args, "--url"):
			fmt.Fprintln(os.Stderr, "INF Your quick Tunnel has been created! Visit it at: https://calm-river-1234.trycloudflare.com")
			fmt.Fprintln(os.Stderr, "INF Registered tunnel connection connIndex=0 for "+os.Args[len(os.Args)-1])
			time.Sleep(time.Minute)
		case os.Getenv("TUNNEL_TOKEN") == "crash":
			fmt.Fprintln(os.Stderr, "ERR Provided Tunnel token is not valid")
			os.Exit(1)
		default:
			// The token arrives in the environment; a log line that quotes one is masked.
			fmt.Fprintln(os.Stderr, "INF token "+os.Getenv("TUNNEL_TOKEN")+" eyJhIjoiYWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXoifQ")
			fmt.Fprintln(os.Stderr, "INF Connection 4c1d2e3f-aaaa registered")
			time.Sleep(time.Minute)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestAsset(t *testing.T) {
	for in, want := range map[[2]string]string{{"linux", "amd64"}: "cloudflared-linux-amd64", {"windows", "amd64"}: "cloudflared-windows-amd64.exe",
		{"darwin", "arm64"}: "cloudflared-darwin-arm64.tgz", {"windows", "arm64"}: "", {"plan9", "amd64"}: ""} {
		if got, _ := Asset(in[0], in[1]); got != want {
			t.Errorf("%v: %q", in, got)
		}
	}
}

func setup(t *testing.T) (*Service, projects.Caller) {
	t.Helper()
	database, err := db.Open(filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	for _, q := range []string{
		`INSERT INTO workspaces (id, name, settings, created_at) VALUES ('w1', 'Lab', '{}', 1)`,
		`INSERT INTO services (id, workspace_id, project_id, name, kind, driver, source, restart_policy, auto_start, port, created_at, updated_at)
		 VALUES ('web', 'w1', 'p1', 'web', 'app', 'native', '{"type":"folder","path":"/x"}', 'never', 0, 3100, 1, 1)`,
		`INSERT INTO services (id, workspace_id, project_id, name, kind, driver, source, restart_policy, auto_start, created_at, updated_at)
		 VALUES ('worker', 'w1', 'p1', 'worker', 'worker', 'native', '{"type":"folder","path":"/x"}', 'never', 0, 1, 1)`,
	} {
		if _, err := database.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	self, _ := os.Executable()
	t.Setenv("TUNNELS_FAKE", "1")
	box, _ := secretbox.New(make([]byte, 32))
	s := &Service{DB: database, Secrets: box, Cloudflared: &Cloudflared{DataDir: t.TempDir(),
		Env: func(k string) string {
			if k == "SELFHOST_CLOUDFLARED" {
				return self
			}
			return ""
		}}}
	t.Cleanup(s.Shutdown)
	return s, projects.Caller{WorkspaceID: "w1", UserID: "u1", DeviceID: "d1"}
}

func waitFor(t *testing.T, s *Service, c projects.Caller, id, state string) Status {
	t.Helper()
	for deadline := time.Now().Add(15 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		st, err := s.Get(context.Background(), c, id)
		if err != nil {
			t.Fatal(err)
		}
		if st.State == state {
			return st
		}
		if time.Now().After(deadline) {
			t.Fatalf("wanted %s, got %+v", state, st)
		}
	}
}

func TestQuickTunnel(t *testing.T) {
	s, c := setup(t)
	ctx := context.Background()
	if _, err := s.Start(ctx, c, "worker", StartInput{Kind: "quick"}); err == nil {
		t.Fatal("a quick tunnel for an app without a port")
	}
	if _, err := s.Start(ctx, c, "web", StartInput{Kind: "token"}); err == nil {
		t.Fatal("a token tunnel without a token")
	}
	st, err := s.Start(ctx, c, "web", StartInput{Kind: "quick", AutoStart: true})
	if err != nil || !st.Configured || *st.Kind != "quick" {
		t.Fatal(st, err)
	}
	st = waitFor(t, s, c, "web", "online")
	if st.PublicURL == nil || *st.PublicURL != "https://calm-river-1234.trycloudflare.com" || !strings.Contains(strings.Join(st.Logs, "\n"), "127.0.0.1:3100") {
		t.Fatal(st)
	}
	// Stopped: off, and it won't start with the engine.
	if st, err = s.Stop(ctx, c, "web"); err != nil || st.State != "off" || st.AutoStart || !st.Configured {
		t.Fatal(st, err)
	}
	if st, err = s.Remove(ctx, c, "web"); err != nil || st.Configured {
		t.Fatal(st, err)
	}
}

func TestTokenTunnel(t *testing.T) {
	s, c := setup(t)
	ctx := context.Background()
	token := "secret-connector-token-0123456789"
	if _, err := s.Start(ctx, c, "web", StartInput{Kind: "token", Token: token, Hostname: "app.example.com", AutoStart: true}); err != nil {
		t.Fatal(err)
	}
	st := waitFor(t, s, c, "web", "online")
	logs := strings.Join(st.Logs, "\n")
	if *st.PublicURL != "https://app.example.com" || !strings.Contains(logs, token) || strings.Contains(logs, "eyJhIjoi") {
		t.Fatal(st)
	}
	var stored string
	_ = s.DB.QueryRow(`SELECT token FROM tunnels WHERE service_id = 'web'`).Scan(&stored)
	if stored == token || !strings.HasPrefix(stored, "v1.") {
		t.Fatal("the token isn't sealed:", stored)
	}
	// Started again with the engine; then again without a token: the stored one is reused.
	s.Shutdown()
	if err := s.Resume(ctx, "w1"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, s, c, "web", "online")
	if _, err := s.Start(ctx, c, "web", StartInput{Kind: "token"}); err != nil {
		t.Fatal(err)
	}
	if st := waitFor(t, s, c, "web", "online"); *st.Hostname != "app.example.com" {
		t.Fatal(st)
	}
}

func TestCrashIsReportedAndRetried(t *testing.T) {
	s, c := setup(t)
	if _, err := s.Start(context.Background(), c, "web", StartInput{Kind: "token", Token: "crash"}); err != nil {
		t.Fatal(err)
	}
	st := waitFor(t, s, c, "web", "failed")
	for deadline := time.Now().Add(5 * time.Second); st.Error == nil && time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		st, _ = s.Get(context.Background(), c, "web")
	}
	if st.Error == nil || !strings.Contains(*st.Error, "cloudflared stopped (code 1): ERR Provided Tunnel token is not valid") {
		t.Fatal(st)
	}
	for deadline := time.Now().Add(5 * time.Second); !strings.Contains(strings.Join(st.Logs, "\n"), "Trying again in 2s"); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal(st.Logs)
		}
		st, _ = s.Get(context.Background(), c, "web")
	}
}
