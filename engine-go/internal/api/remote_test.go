package api

import (
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/remote"
)

func TestRemoteAccess(t *testing.T) {
	s := newServer(t)
	dataDir := t.TempDir()
	s.Remote = &remote.Service{DB: s.Projects.DB, DataDir: dataDir, Handler: s.Handler(Network)}
	t.Cleanup(s.Remote.Shutdown)
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)

	off := do(t, h, "GET", "/remote-access", "", token).body
	if off["enabled"] != false || off["listening"] != false || off["port"] != float64(7443) || !strings.HasPrefix(off["fingerprint"].(string), "SHA256:") {
		t.Fatal(off)
	}
	if c := do(t, h, "PATCH", "/remote-access", `{"port":0}`, token); c.status != 400 {
		t.Fatal(c)
	}
	l, _ := net.Listen("tcp", "127.0.0.1:0")
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	on := do(t, h, "PATCH", "/remote-access", fmt.Sprintf(`{"enabled":true,"host":"127.0.0.1","port":%d}`, port), token)
	if on.body["listening"] != true || on.body["error"] != nil || on.body["port"] != float64(port) {
		t.Fatal(on)
	}
	// A port in use is reported, not fatal.
	busy, _ := net.Listen("tcp", "127.0.0.1:0")
	defer busy.Close()
	clash := do(t, h, "PATCH", "/remote-access", fmt.Sprintf(`{"enabled":true,"port":%d}`, busy.Addr().(*net.TCPAddr).Port), token).body
	if clash["listening"] != false || !strings.Contains(fmt.Sprint(clash["error"]), "already in use") {
		t.Fatal(clash)
	}
	on = do(t, h, "PATCH", "/remote-access", fmt.Sprintf(`{"enabled":true,"port":%d}`, port), token)
	if on.body["listening"] != true {
		t.Fatal(on)
	}
	pin := on.body["fingerprint"].(string)

	// A client that pins the key, as the desktop app does.
	client := &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{TLSClientConfig: &tls.Config{
		InsecureSkipVerify: true, //nolint:gosec // the pin below is the check
		VerifyConnection: func(cs tls.ConnectionState) error {
			sum := sha256.Sum256(cs.PeerCertificates[0].RawSubjectPublicKeyInfo)
			if got := "SHA256:" + base64.StdEncoding.EncodeToString(sum[:]); got != pin {
				return fmt.Errorf("pin %s, want %s", got, pin)
			}
			return nil
		}}}}
	get := func(path string) (int, map[string]any) {
		t.Helper()
		res, err := client.Get(fmt.Sprintf("https://127.0.0.1:%d%s", port, path))
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		raw, _ := io.ReadAll(res.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		return res.StatusCode, body
	}
	if status, body := get("/system/hello"); status != 200 || body["product"] != "selfhost-helper" {
		t.Fatal(status, body)
	}
	// Over the network, never local: the setup code isn't given out.
	if status, _ := get("/auth/setup"); status == 200 {
		t.Fatal("a local-only route answered remotely")
	}

	// Invites carry where to connect and the key to pin.
	invite := do(t, h, "POST", "/invites", `{"roleIds":[],"address":"box.lan:7443"}`, token)
	link, _ := invite.body["link"].(string)
	if !strings.HasPrefix(link, "selfhost://join?code=") || !strings.Contains(link, "address=box.lan%3A7443") ||
		!strings.Contains(link, "fingerprint="+strings.NewReplacer("+", "%2B", "/", "%2F", "=", "%3D", ":", "%3A").Replace(pin)) {
		t.Fatal(invite)
	}

	if st := do(t, h, "PATCH", "/remote-access", `{"enabled":false}`, token).body; st["listening"] != false || st["host"] != "127.0.0.1" {
		t.Fatal(st)
	}
	if _, err := client.Get(fmt.Sprintf("https://127.0.0.1:%d/system/hello", port)); err == nil {
		t.Fatal("still listening")
	}
	if invite := do(t, h, "POST", "/invites", `{"roleIds":[]}`, token); invite.body["link"] != nil {
		t.Fatal(invite)
	}
}
