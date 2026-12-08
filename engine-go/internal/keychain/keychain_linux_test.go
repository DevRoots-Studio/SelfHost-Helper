package keychain

import (
	"os"
	"os/exec"
	"strings"
	"testing"

	"golang.org/x/sys/unix"
)

func TestReadsAKeyLeftInTheKernelKeyring(t *testing.T) {
	account := "secret-key:go-engine-test"
	id, err := unix.AddKey("user", "keyring:"+account+"@"+Service, []byte("the-key"), unix.KEY_SPEC_SESSION_KEYRING)
	if err != nil {
		t.Skip("no kernel keyring here:", err)
	}
	defer unix.KeyctlInt(unix.KEYCTL_UNLINK, id, unix.KEY_SPEC_SESSION_KEYRING, 0, 0)
	if v, ok := KernelKey(account); !ok || v != "the-key" {
		t.Fatal(v, ok)
	}
	if _, ok := KernelKey("secret-key:absent"); ok {
		t.Fatal("found a key that isn't there")
	}
}

// Uses the session's Secret Service; opt in with SELFHOST_KEYCHAIN_TEST=1 (run it inside a
// throwaway D-Bus session with an unlocked keyring, as CI does).
func TestSecretServiceRoundTrip(t *testing.T) {
	if os.Getenv("SELFHOST_KEYCHAIN_TEST") != "1" {
		t.Skip("set SELFHOST_KEYCHAIN_TEST=1 to use the session's Secret Service")
	}
	k := System()
	if k == nil {
		t.Fatal("no Secret Service")
	}
	account := "secret-key:go-engine-test"
	if _, ok, err := k.Get(account); ok || err != nil {
		t.Fatal(ok, err)
	}
	for _, value := range []string{"first-value", "second-value"} {
		if err := k.Set(account, value); err != nil {
			t.Fatal(err)
		}
		if got, ok, err := k.Get(account); err != nil || !ok || got != value {
			t.Fatal(got, ok, err)
		}
	}
	// libsecret finds it by the keyring library's attributes.
	out, err := exec.Command("secret-tool", "lookup", "service", Service, "username", account).Output()
	if err != nil || string(out) != "second-value" {
		t.Fatalf("secret-tool: %q %v", out, err)
	}
	_ = exec.Command("secret-tool", "clear", "service", Service, "username", account).Run()
}

// An entry the TypeScript engine's keyring library wrote ("account=value"), read back here.
func TestReadsTheTypeScriptEnginesEntry(t *testing.T) {
	account, value, ok := strings.Cut(os.Getenv("SELFHOST_KEYCHAIN_FROM_NODE"), "=")
	if !ok {
		t.Skip("set SELFHOST_KEYCHAIN_FROM_NODE=account=value after writing it with @napi-rs/keyring")
	}
	k := System()
	if k == nil {
		t.Fatal("no Secret Service")
	}
	if got, found, err := k.Get(account); err != nil || !found || got != value {
		t.Fatal(got, found, err)
	}
}
