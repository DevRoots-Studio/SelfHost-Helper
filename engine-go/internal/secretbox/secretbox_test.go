package secretbox

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestRoundTrip(t *testing.T) {
	box, _ := New(bytes.Repeat([]byte{7}, 32))
	sealed := box.Encrypt("héllo")
	if !strings.HasPrefix(sealed, "v1.") {
		t.Fatal(sealed)
	}
	plain, err := box.Decrypt(sealed)
	if err != nil || plain != "héllo" {
		t.Fatalf("%q %v", plain, err)
	}
	if _, err := box.Decrypt("v1.x.y"); err == nil {
		t.Fatal("accepted a damaged secret")
	}
}

// A secret sealed by the TypeScript engine opens here, and the other way round.
func TestSameFormatAsNode(t *testing.T) {
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("no node")
	}
	key := bytes.Repeat([]byte{9}, 32)
	box, _ := New(key)
	script := `
const crypto = require("node:crypto");
const key = Buffer.alloc(32, 9);
const [mode, value] = process.argv.slice(1);
if (mode === "seal") {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([c.update(value, "utf8"), c.final()]);
  process.stdout.write(["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join("."));
} else {
  const [, iv, tag, data] = value.split(".");
  const d = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  process.stdout.write(Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8"));
}`
	out, err := exec.Command("node", "-e", script, "seal", "from node").Output()
	if err != nil {
		t.Fatal(err)
	}
	if plain, err := box.Decrypt(string(out)); err != nil || plain != "from node" {
		t.Fatalf("%q %v", plain, err)
	}
	out, err = exec.Command("node", "-e", script, "open", box.Encrypt("from go")).Output()
	if err != nil || string(out) != "from go" {
		t.Fatalf("%q %v", out, err)
	}
}

func TestLoadKeepsTheKeyAndRefusesToLoseSecrets(t *testing.T) {
	dir := t.TempDir()
	none := func() (bool, error) { return false, nil }
	first, err := Load(dir, "", none)
	if err != nil || first.Source != "file" {
		t.Fatal(first, err)
	}
	again, _ := Load(dir, "", none)
	if !bytes.Equal(first.Key, again.Key) {
		t.Fatal("key changed")
	}
	info, _ := os.Stat(filepath.Join(dir, KeyFile))
	if info.Mode().Perm()&0o077 != 0 && os.PathSeparator == '/' {
		t.Fatalf("key file mode %v", info.Mode())
	}
	other := t.TempDir()
	if _, err := Load(other, "", func() (bool, error) { return true, nil }); err == nil {
		t.Fatal("made a new key over existing secrets")
	}
}
