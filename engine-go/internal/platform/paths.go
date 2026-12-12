// Package platform holds the per-user places the engine uses (ADR-0010, ADR-0054): its data
// folder, the pipes the engine and the supervisor listen on, and how to listen on them.
package platform

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"os/user"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
)

const appDir = "SelfHost Helper"

// OwnerSetupCodeFile is the file in the data folder holding the one-time owner setup code while
// no owner exists (ADR-0008).
const OwnerSetupCodeFile = "owner-setup-code"

// Env reads a variable, treating empty as unset (as the TypeScript engine's `??` and `||` do).
func Env(key string) string { return os.Getenv(key) }

// DataDir is the engine's data folder: SELFHOST_DATA_DIR, else the per-user default (03-daemon).
func DataDir() string {
	if dir := Env("SELFHOST_DATA_DIR"); dir != "" {
		abs, err := filepath.Abs(dir)
		if err == nil {
			return abs
		}
		return dir
	}
	home, _ := os.UserHomeDir()
	switch runtime.GOOS {
	case "windows":
		appData := Env("APPDATA")
		if appData == "" {
			appData = filepath.Join(home, "AppData", "Roaming")
		}
		return filepath.Join(appData, appDir, "daemon")
	case "darwin":
		return filepath.Join(home, "Library", "Application Support", appDir, "daemon")
	default:
		xdg := Env("XDG_DATA_HOME")
		if xdg == "" {
			xdg = filepath.Join(home, ".local", "share")
		}
		return filepath.Join(xdg, "selfhost-helper", "daemon")
	}
}

var unsafeUser = regexp.MustCompile(`[^A-Za-z0-9_.-]`)
var secretPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

func username() string {
	if u, err := user.Current(); err == nil {
		name := u.Username
		// Windows reports DOMAIN\user; Node's os.userInfo() gives just the user.
		if i := strings.LastIndexByte(name, '\\'); i >= 0 {
			name = name[i+1:]
		}
		return name
	}
	return "user"
}

// runtimeDir is XDG_RUNTIME_DIR or the temp folder, as Node's os.tmpdir() gives it.
func runtimeDir() string {
	if dir := Env("XDG_RUNTIME_DIR"); dir != "" {
		return dir
	}
	return strings.TrimRight(os.TempDir(), "/")
}

// PipeName is `<name>-<user>`: a named pipe ending with the user's pipe secret on Windows
// (ADR-0054), a socket in the runtime folder elsewhere.
func PipeName(name string) string {
	safe := unsafeUser.ReplaceAllString(username(), "_")
	if runtime.GOOS == "windows" {
		suffix := ""
		if secret, err := PipeSecret(); err == nil && secretPattern.MatchString(secret) {
			suffix = "-" + secret
		}
		return `\\.\pipe\` + name + "-" + safe + suffix
	}
	return strings.TrimRight(runtimeDir(), "/") + "/" + name + "-" + safe + ".sock"
}

// EnginePipe is the engine's default local endpoint.
func EnginePipe() string { return PipeName("selfhost-daemon") }

// SupervisorPipe is the supervisor's: SELFHOST_SUPERVISOR_PIPE, else the per-user default.
func SupervisorPipe() string {
	if pipe := Env("SELFHOST_SUPERVISOR_PIPE"); pipe != "" {
		return pipe
	}
	return PipeName("selfhost-supervisor")
}

// pipeSecretFile is in the user's local (not roaming) app data, readable by them only.
func pipeSecretFile() string {
	local := Env("LOCALAPPDATA")
	if local == "" {
		home, _ := os.UserHomeDir()
		local = filepath.Join(home, "AppData", "Local")
	}
	return filepath.Join(local, appDir, "pipe-secret")
}

// PipeSecret is this user's pipe secret on Windows, made the first time any program asks for it.
// Every program must agree on it, so it's created at most once (O_EXCL): the second of two
// programs starting together reads the first one's.
func PipeSecret() (string, error) {
	if runtime.GOOS != "windows" {
		return "", nil
	}
	file := pipeSecretFile()
	read := func() string {
		data, err := os.ReadFile(file)
		if err != nil {
			return ""
		}
		value := strings.TrimSpace(string(data))
		if secretPattern.MatchString(value) {
			return value
		}
		return ""
	}
	if existing := read(); existing != "" {
		return existing, nil
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return "", err
	}
	var raw [16]byte
	_, _ = rand.Read(raw[:])
	secret := hex.EncodeToString(raw[:])
	f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err == nil {
		_, err = f.WriteString(secret)
		_ = f.Close()
		return secret, err
	}
	if !errors.Is(err, fs.ErrExist) {
		return "", err
	}
	if theirs := read(); theirs != "" {
		return theirs, nil
	}
	// Damaged: replace it.
	return secret, os.WriteFile(file, []byte(secret), 0o600)
}

// EnsurePrivateDir creates a folder only this user can read, and tightens one others can.
func EnsurePrivateDir(dir string) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if runtime.GOOS == "windows" {
		return nil
	}
	info, err := os.Stat(dir)
	if err != nil {
		return err
	}
	if info.Mode().Perm()&0o077 != 0 && ownedByMe(info) {
		return os.Chmod(dir, 0o700)
	}
	return nil
}
