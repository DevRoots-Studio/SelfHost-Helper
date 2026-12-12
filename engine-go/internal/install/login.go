package install

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// Starting the engine when this person logs in (ADR-0055, ADR-0059), so apps set to start with
// the computer come back after a reboot without anyone opening the desktop app:
//
//   - Windows: a value in the user's Run key. selfhost.exe is a console program, so it runs
//     inside `conhost.exe --headless`, which gives it a console without a window; it starts the
//     engine in the background (`selfhost start`) and exits.
//   - macOS: a launchd user agent running `selfhost serve`, restarted if it crashes.
//   - Linux: a `systemd --user` unit doing the same.
//
// Registering is idempotent, and an engine that finds another one running exits with code 0, so
// none of these restart it in a loop. The names are the TypeScript engine's, so either one's
// install replaces the other's.
const (
	RunKey       = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
	RunValue     = "SelfHost Engine"
	LaunchdLabel = "com.selfhosthelper.engine"
	SystemdUnit  = "selfhost-engine.service"
)

// Run runs a program and fails when it doesn't exit with 0.
type Run func(command string, args ...string) error

// RunCommand is Run for real, with a 30 s limit and no window.
func RunCommand(command string, args ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, command, args...)
	hideWindow(cmd)
	if out, err := cmd.CombinedOutput(); err != nil {
		if msg := strings.TrimSpace(string(out)); msg != "" {
			return fmt.Errorf("%s: %w: %s", command, err, msg)
		}
		return fmt.Errorf("%s: %w", command, err)
	}
	return nil
}

// LoginFacts is what registering the login start needs.
type LoginFacts struct {
	GOOS   string
	Home   string
	Layout Layout
	// PathEnv is PATH for the engine, so it finds the same tools as from a terminal.
	PathEnv string
	// SystemRoot is Windows' folder (%SystemRoot%), for conhost.exe.
	SystemRoot string
	// TmpDir is macOS's per-user temporary folder ($TMPDIR), where the engine's socket is: launchd
	// doesn't pass it to agents, so without it the engine would listen in /tmp instead, where
	// neither the CLI nor the desktop app looks.
	TmpDir string
}

// RunKeyCommand is the Run key's command: the engine started in the background, with no window.
func RunKeyCommand(exe, systemRoot string) string {
	if systemRoot == "" {
		systemRoot = `C:\Windows`
	}
	conhost := strings.TrimRight(systemRoot, `\`) + `\System32\conhost.exe`
	return `"` + conhost + `" --headless "` + exe + `" start`
}

var xmlEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")

// LaunchdPlist is the launchd user agent: runs at login, restarted only after a crash (not after
// a clean exit). tmpDir is $TMPDIR, set for the engine when not empty.
func LaunchdPlist(l Layout, pathEnv, tmpDir string) string {
	x := xmlEscaper.Replace
	tmp := ""
	if tmpDir != "" {
		tmp = "\n    <key>TMPDIR</key>\n    <string>" + x(tmpDir) + "</string>"
	}
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>` + LaunchdLabel + `</string>
  <key>ProgramArguments</key>
  <array>
    <string>` + x(l.Exe) + `</string>
    <string>serve</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>` + x(pathEnv) + `</string>` + tmp + `
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>` + x(l.LogFile) + `</string>
  <key>StandardErrorPath</key>
  <string>` + x(l.LogFile) + `</string>
</dict>
</plist>
`
}

// systemdWord is one systemd word: quoted, with its quotes, backslashes and specifiers escaped.
func systemdWord(s string) string {
	return `"` + strings.NewReplacer(`\`, `\\`, `"`, `\"`, "%", "%%").Replace(s) + `"`
}

// SystemdUnitFile is the `systemd --user` unit: started at login, restarted only after a crash.
func SystemdUnitFile(l Layout, pathEnv string) string {
	log := strings.ReplaceAll(l.LogFile, "%", "%%")
	return `[Unit]
Description=SelfHost Helper engine

[Service]
ExecStart=` + systemdWord(l.Exe) + ` serve
Environment=` + systemdWord("PATH="+pathEnv) + `
Restart=on-failure
RestartSec=5
StandardOutput=append:` + log + `
StandardError=append:` + log + `

[Install]
WantedBy=default.target
`
}

func plistFile(home string) string {
	return filepath.Join(home, "Library", "LaunchAgents", LaunchdLabel+".plist")
}
func unitFile(home string) string {
	return filepath.Join(home, ".config", "systemd", "user", SystemdUnit)
}
func launchdDomain() string { return "gui/" + strconv.Itoa(os.Getuid()) }

// PrivateLog creates the log readable by this user only, before launchd or systemd create it
// readable by everyone: it can hold the owner setup code.
func PrivateLog(file string) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(file, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_ = f.Close()
	if runtime.GOOS != "windows" {
		return os.Chmod(file, 0o600)
	}
	return nil
}

// RegisterLogin registers the login start and says where it went.
func RegisterLogin(f LoginFacts, run Run) (string, error) {
	switch f.GOOS {
	case "windows":
		command := RunKeyCommand(f.Layout.Exe, f.SystemRoot)
		if err := run("reg", "add", RunKey, "/v", RunValue, "/t", "REG_SZ", "/d", command, "/f"); err != nil {
			return "", err
		}
		return RunKey + `\` + RunValue, nil
	case "darwin", "linux":
	default:
		return "", fmt.Errorf("starting at login isn't supported on %s", f.GOOS)
	}
	if err := PrivateLog(f.Layout.LogFile); err != nil {
		return "", err
	}
	if f.GOOS == "darwin" {
		file := plistFile(f.Home)
		if err := writeFile(file, LaunchdPlist(f.Layout, f.PathEnv, f.TmpDir)); err != nil {
			return "", err
		}
		// Replace a loaded agent (an older install), then load this one; it starts the engine now.
		_ = run("launchctl", "bootout", launchdDomain()+"/"+LaunchdLabel)
		return file, run("launchctl", "bootstrap", launchdDomain(), file)
	}
	file := unitFile(f.Home)
	if err := writeFile(file, SystemdUnitFile(f.Layout, f.PathEnv)); err != nil {
		return "", err
	}
	if err := run("systemctl", "--user", "daemon-reload"); err != nil {
		return "", err
	}
	return file, run("systemctl", "--user", "enable", SystemdUnit)
}

func writeFile(file, content string) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return err
	}
	return os.WriteFile(file, []byte(content), 0o644)
}

// UnregisterLogin removes the login start; nothing happens for what isn't there.
func UnregisterLogin(goos, home string, run Run) {
	switch goos {
	case "windows":
		_ = run("reg", "delete", RunKey, "/v", RunValue, "/f")
	case "darwin":
		_ = run("launchctl", "bootout", launchdDomain()+"/"+LaunchdLabel)
		_ = os.Remove(plistFile(home))
	case "linux":
		_ = run("systemctl", "--user", "disable", SystemdUnit)
		if err := os.Remove(unitFile(home)); err != nil && !errors.Is(err, os.ErrNotExist) {
			return
		}
		_ = run("systemctl", "--user", "daemon-reload")
	}
}
