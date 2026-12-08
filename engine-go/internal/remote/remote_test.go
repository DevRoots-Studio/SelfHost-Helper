package remote

import (
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestIdentity(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC)
	first, err := LoadOrCreate(dir, now, []string{"box"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(first.Fingerprint, "SHA256:") || first.Certificate.Leaf.Subject.CommonName != "SelfHost Helper" ||
		strings.Join(first.Certificate.Leaf.DNSNames, ",") != "localhost,box" {
		t.Fatal(first.Fingerprint, first.Certificate.Leaf.DNSNames)
	}
	for _, f := range []string{"key.pem", "cert.pem"} {
		if info, _ := os.Stat(filepath.Join(dir, "tls", f)); info == nil || (info.Mode().Perm()&0o077 != 0 && os.PathSeparator == '/') {
			t.Fatal(f, info)
		}
	}
	// Loaded again: the same certificate. Near its end: a new one, with the same key and pin.
	again, _ := LoadOrCreate(dir, now.Add(24*time.Hour), nil)
	if !again.NotAfter.Equal(first.NotAfter) {
		t.Fatal("reissued too early")
	}
	renewed, _ := LoadOrCreate(dir, now.Add(800*24*time.Hour), nil)
	if renewed.NotAfter.Equal(first.NotAfter) || renewed.Fingerprint != first.Fingerprint {
		t.Fatal("not renewed with the same key")
	}
}

// Node's crypto (as the TypeScript engine uses it) reads the same pin from a certificate made
// here, from a key it made: a paired client keeps working whichever engine runs.
func TestTheTypeScriptEngineAgrees(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("no node")
	}
	dir := t.TempDir()
	_ = os.MkdirAll(filepath.Join(dir, "tls"), 0o700)
	script := `
const crypto = require("node:crypto"), fs = require("node:fs"), path = require("node:path");
const [mode, dir] = process.argv.slice(1);
const tls = path.join(dir, "tls");
if (mode === "key") {
  const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  fs.writeFileSync(path.join(tls, "key.pem"), privateKey.export({ type: "pkcs8", format: "pem" }));
} else {
  const cert = new crypto.X509Certificate(fs.readFileSync(path.join(tls, "cert.pem"), "utf8"));
  const key = crypto.createPrivateKey(fs.readFileSync(path.join(tls, "key.pem"), "utf8"));
  const spki = cert.publicKey.export({ type: "spki", format: "der" });
  console.log(cert.checkPrivateKey(key), "SHA256:" + crypto.createHash("sha256").update(spki).digest("base64"));
}`
	run := func(mode string) string {
		out, err := exec.Command(node, "-e", script, mode, dir).CombinedOutput()
		if err != nil {
			t.Fatal(string(out), err)
		}
		return strings.TrimSpace(string(out))
	}
	run("key")
	id, err := LoadOrCreate(dir, time.Now(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := run("check"); got != "true "+id.Fingerprint {
		t.Fatalf("node says %q, Go %q", got, id.Fingerprint)
	}
}

func TestParseListen(t *testing.T) {
	for in, want := range map[string]string{"7443": "0.0.0.0:7443", "127.0.0.1:9000": "127.0.0.1:9000", "[::1]:9000": "::1:9000"} {
		f, err := ParseListen(in)
		if err != nil || f.Host+":"+strconv.Itoa(f.Port) != want {
			t.Fatal(in, f, err)
		}
	}
	for _, bad := range []string{"x", "70000", "host:"} {
		if _, err := ParseListen(bad); err == nil {
			t.Fatal(bad)
		}
	}
	if f, err := ParseListen(""); f != nil || err != nil {
		t.Fatal(f, err)
	}
}
