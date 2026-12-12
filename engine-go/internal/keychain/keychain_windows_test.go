package keychain

import (
	"os"
	"os/exec"
	"strings"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

var credDelete = advapi32.NewProc("CredDeleteW")

// Writes a throwaway entry to the real Credential Manager; opt in with SELFHOST_KEYCHAIN_TEST=1.
func TestCredentialManagerRoundTrip(t *testing.T) {
	if os.Getenv("SELFHOST_KEYCHAIN_TEST") != "1" {
		t.Skip("set SELFHOST_KEYCHAIN_TEST=1 to use the real Credential Manager")
	}
	account := "secret-key:go-engine-test"
	name, _ := windows.UTF16PtrFromString(target(account))
	defer credDelete.Call(uintptr(unsafe.Pointer(name)), credTypeGeneric, 0)
	k := System()
	if k == nil {
		t.Fatal("no Credential Manager")
	}
	if _, ok, err := k.Get(account); ok || err != nil {
		t.Fatal(ok, err)
	}
	value := "c2VjcmV0LWtleS1mb3ItdGVzdHMtb25seS0xMjM0NTY="
	if err := k.Set(account, value); err != nil {
		t.Fatal(err)
	}
	got, ok, err := k.Get(account)
	if err != nil || !ok || got != value {
		t.Fatal(got, ok, err)
	}
	// Windows itself lists it under the keyring library's name.
	out, _ := exec.Command("cmdkey", "/list").CombinedOutput()
	if !strings.Contains(string(out), "target="+target(account)) {
		t.Fatalf("cmdkey: %s", out)
	}
}
