package api

import (
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tunnels"
)

func TestTunnelRoutes(t *testing.T) {
	s := newServer(t)
	s.Tunnels = &tunnels.Service{DB: s.Projects.DB, Secrets: s.Projects.Secrets, Cloudflared: &tunnels.Cloudflared{DataDir: t.TempDir()}}
	t.Cleanup(s.Tunnels.Shutdown)
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)
	if c := do(t, h, "GET", "/services/nope/tunnel", "", token); c.status != 404 {
		t.Fatal(c)
	}
	for _, body := range []string{`{"kind":"ssh"}`, `{"kind":"token","token":"short"}`, `{"kind":"token","token":"0123456789012345678901","hostname":"not a host"}`} {
		if c := do(t, h, "POST", "/services/nope/tunnel", body, token); c.status != 400 {
			t.Fatal(body, c)
		}
	}
	if c := do(t, h, "POST", "/services/nope/tunnel", `{"kind":"token","token":"0123456789012345678901","hostname":" App.Example.com "}`, token); c.status != 404 {
		t.Fatal(c)
	}
}
