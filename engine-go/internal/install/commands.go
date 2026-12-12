package install

import (
	"context"
	"crypto/ed25519"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/platform"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
)

// PipeAnswers reports whether something accepts connections on the engine's pipe or socket.
func PipeAnswers(pipe string, timeout time.Duration) bool {
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	conn, err := platform.Dial(ctx, pipe)
	if err != nil {
		return false
	}
	_ = conn.Close()
	return true
}

// logTail is the last lines of the engine's log, to say why it didn't start.
func logTail(file string) string {
	data, err := os.ReadFile(file)
	if err != nil {
		return "(no log)"
	}
	lines := strings.Split(strings.TrimRight(string(data), " \t\r\n"), "\n")
	return strings.Join(lines[max(0, len(lines)-20):], "\n")
}

// Self is this executable's path.
func Self() string {
	self, err := os.Executable()
	if err != nil {
		self = os.Args[0]
	}
	if abs, err := filepath.Abs(self); err == nil {
		return abs
	}
	return self
}

// SamePath reports whether two paths name the same file (case-insensitively on Windows).
func SamePath(a, b string) bool {
	a, b = filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}

// Start starts the engine in the background unless it's running: `exe serve`, detached, writing
// to its log. It returns once the engine answers; false if it was already running.
func Start(exe, logFile, pipe string, timeout time.Duration) (bool, error) {
	if pipe == "" {
		pipe = platform.EnginePipe()
	}
	if timeout == 0 {
		timeout = time.Minute
	}
	if PipeAnswers(pipe, time.Second) {
		return false, nil
	}
	if err := PrivateLog(logFile); err != nil {
		return false, err
	}
	log, err := os.OpenFile(logFile, os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return false, err
	}
	fmt.Fprintf(log, "\n--- starting the engine at %s ---\n", time.Now().UTC().Format("2006-01-02T15:04:05.000Z"))
	start := func(detach func(*exec.Cmd)) (*exec.Cmd, error) {
		cmd := exec.Command(exe, "serve")
		cmd.Stdout, cmd.Stderr = log, log
		detach(cmd)
		return cmd, cmd.Start()
	}
	cmd, err := start(supervisor.DetachAttr)
	if err != nil {
		// Windows: a job that forbids breaking away (CI runners, some terminals) refuses it.
		cmd, err = start(supervisor.DetachAttrInJob)
	}
	_ = log.Close()
	if err != nil {
		return false, fmt.Errorf("couldn't run %s: %w", exe, err)
	}
	var exited atomic.Int64
	exited.Store(-1)
	go func() {
		_ = cmd.Wait()
		exited.Store(int64(cmd.ProcessState.ExitCode()))
	}()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		time.Sleep(250 * time.Millisecond)
		if PipeAnswers(pipe, time.Second) {
			return true, nil
		}
		// Code 0: another engine was starting at the same moment and won; it counts if it answers.
		if code := exited.Load(); code > 0 {
			return false, fmt.Errorf("the engine stopped (code %d):\n%s", code, logTail(logFile))
		}
	}
	return false, fmt.Errorf("the engine didn't answer in time:\n%s", logTail(logFile))
}

// Stop asks the engine to stop (ADR-0058) and waits until it has; false if it wasn't running.
func Stop(pipe string, timeout time.Duration) (bool, error) {
	if pipe == "" {
		pipe = platform.EnginePipe()
	}
	if timeout == 0 {
		timeout = 30 * time.Second
	}
	if !PipeAnswers(pipe, time.Second) {
		return false, nil
	}
	client := &http.Client{Timeout: 10 * time.Second, Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) { return platform.Dial(ctx, pipe) },
	}}
	res, err := client.Post("http://local-daemon/system/shutdown", "application/json", strings.NewReader("{}"))
	if err != nil {
		return false, err
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return false, fmt.Errorf("the engine refused to stop (%d)", res.StatusCode)
	}
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if !PipeAnswers(pipe, time.Second) {
			return true, nil
		}
		time.Sleep(250 * time.Millisecond)
	}
	return false, errors.New("the engine didn't stop in time")
}

func copyFile(from, to string) error {
	src, err := os.Open(from)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(dst, src); err != nil {
		_ = dst.Close()
		return err
	}
	if err := dst.Close(); err != nil {
		return err
	}
	if runtime.GOOS != "windows" {
		return os.Chmod(to, 0o755)
	}
	return nil
}

// Install installs this executable for this user: it copies it into place (stopping an engine
// that runs from the old copy; on Windows a running copy is moved aside, since it can't be
// replaced), starts it at login, puts it on PATH (Windows), and starts it.
func Install(version string, out io.Writer) error {
	layout := ThisLayout()
	self := Self()
	if !SamePath(self, layout.Exe) {
		if stopped, _ := Stop("", 0); stopped {
			fmt.Fprintln(out, "Stopped the engine that was running.")
		}
		if err := os.MkdirAll(layout.Dir, 0o755); err != nil {
			return err
		}
		old := layout.Exe + ".old"
		_ = os.Remove(old)
		if _, err := os.Stat(layout.Exe); err == nil {
			if err := os.Rename(layout.Exe, old); err != nil {
				return err
			}
		}
		if err := copyFile(self, layout.Exe); err != nil {
			return err
		}
		// Still running (a supervisor from before keeps the apps up); the next install removes it.
		_ = os.Remove(old)
	}
	fmt.Fprintf(out, "Installed %s (%s)\n", layout.Exe, version)

	home, _ := os.UserHomeDir()
	where, err := RegisterLogin(LoginFacts{GOOS: runtime.GOOS, Home: home, Layout: layout,
		PathEnv: os.Getenv("PATH"), SystemRoot: os.Getenv("SystemRoot"), TmpDir: os.Getenv("TMPDIR")}, RunCommand)
	if err != nil {
		// A server or container without a user session (no `systemd --user`): it still runs, and
		// whatever starts programs there can run `selfhost serve`.
		fmt.Fprintf(out, "It won't start by itself when you log in: %v\n", err)
	} else {
		fmt.Fprintf(out, "Starts when you log in (%s)\n", where)
	}
	if runtime.GOOS == "windows" {
		if err := setUserPath(layout.Dir, true); err != nil {
			return err
		}
		if err := addUninstallEntry(layout, version, RunCommand); err != nil {
			return err
		}
		fmt.Fprintln(out, "Added to your PATH (new terminals) and to Settings → Apps")
	} else if !slices.Contains(filepath.SplitList(os.Getenv("PATH")), layout.Dir) {
		fmt.Fprintf(out, "Add %s to your PATH to run \"selfhost\" from any terminal.\n", layout.Dir)
	}

	started, err := Start(layout.Exe, layout.LogFile, "", 0)
	if err != nil {
		return err
	}
	if started {
		fmt.Fprintln(out, "The engine is running.")
	} else {
		fmt.Fprintln(out, "The engine was already running.")
	}
	fmt.Fprintln(out, `Run "selfhost pair" for the code that makes you its owner.`)
	return nil
}

func setUserPath(dir string, add bool) error {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "powershell.exe", "-NoProfile", "-NonInteractive", "-Command", UserPathScript(add))
	cmd.Env = append(os.Environ(), "SELFHOST_INSTALL_DIR="+dir)
	hideWindow(cmd)
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("powershell.exe: %w", err)
	}
	return nil
}

// Uninstall removes the engine: it stops it and every app it runs, stops starting it at login,
// and deletes the executable. The data folder stays (apps, settings, backups), for a later
// install.
func Uninstall(out io.Writer) error {
	layout := ThisLayout()
	if stopped, _ := Stop("", 0); stopped {
		fmt.Fprintln(out, "Stopped the engine.")
	}
	if sup, err := supervisor.Connect(platform.SupervisorPipe(), nil); err == nil {
		if list, err := sup.List(); err == nil {
			for _, p := range list {
				_ = sup.Stop(p.ID, 10*time.Second)
			}
		}
		pid := sup.Pid
		sup.Close()
		if pid > 0 {
			terminate(pid)
		}
		fmt.Fprintln(out, "Stopped the apps and the supervisor.")
	}
	home, _ := os.UserHomeDir()
	UnregisterLogin(runtime.GOOS, home, RunCommand)
	if runtime.GOOS == "windows" {
		_ = setUserPath(layout.Dir, false)
		_ = RunCommand("reg", "delete", UninstallKey, "/f")
	}
	if runtime.GOOS == "windows" && SamePath(Self(), layout.Exe) {
		deleteAfterExit(layout)
	} else {
		_ = os.Remove(layout.Exe)
		_ = os.Remove(layout.Exe + ".old")
	}
	fmt.Fprintf(out, "Uninstalled. Your apps' data stays in %s.\n", layout.DataDir)
	return nil
}

// InstalledVersion is what `exe --version` says, or "" if it doesn't run.
func InstalledVersion(exe string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "--version")
	hideWindow(cmd)
	out, err := cmd.Output()
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(out))
}

// Update updates the installed engine to the newest release: its list of files must carry the
// release key's signature, and the download must match the list. The new executable is checked
// (--version) before it replaces the old one; the engine restarts on it, and the apps keep
// running under the supervisor meanwhile. It reports whether there was a newer version.
func Update(version, releaseKey string, check bool, out io.Writer) (bool, error) {
	if releaseKey == "" {
		return false, errors.New("this build can't update itself: it wasn't built with the release key")
	}
	key, err := ParsePublicKey(releaseKey)
	if err != nil {
		return false, err
	}
	return update(ThisLayout(), version, key, check, out, "")
}

// update is Update for a layout and the engine on pipe ("" for this user's).
func update(layout Layout, version string, key ed25519.PublicKey, check bool, out io.Writer, pipe string) (bool, error) {
	if _, err := os.Stat(layout.Exe); err != nil {
		return false, errors.New(`the engine isn't installed. Run "selfhost install" first`)
	}
	current := InstalledVersion(layout.Exe)
	if current == "" {
		current = version
	}
	// A mirror (or a test's server) can stand in for GitHub; what it serves must still be signed.
	releases := strings.TrimRight(platform.Env("SELFHOST_RELEASES_URL"), "/")
	latestBase, downloadBase := "", ""
	if releases != "" {
		latestBase = releases + "/latest/download"
	}
	ctx := context.Background()
	latest, err := FetchLatest(ctx, key, latestBase)
	if err != nil {
		return false, err
	}
	if !IsNewer(latest.Version, current) {
		fmt.Fprintf(out, "The engine is up to date (%s).\n", current)
		return false, nil
	}
	if check {
		fmt.Fprintf(out, "Version %s is available (this is %s).\n", latest.Version, current)
		return true, nil
	}
	fmt.Fprintf(out, "Downloading %s…\n", latest.Version)
	// On Windows, programs are found by their extension.
	next := layout.Exe + ".new"
	if runtime.GOOS == "windows" {
		next = strings.TrimSuffix(layout.Exe, ".exe") + ".new.exe"
	}
	if releases != "" {
		downloadBase = releases + "/download/v" + latest.Version
	}
	if err := DownloadEngine(ctx, latest, PlatformKey(runtime.GOOS, runtime.GOARCH), next, downloadBase); err != nil {
		return false, err
	}
	if InstalledVersion(next) != latest.Version {
		_ = os.Remove(next)
		return false, fmt.Errorf("the downloaded engine doesn't run here, so %s stays", current)
	}
	wasRunning, err := Stop(pipe, 0)
	if err != nil {
		return false, err
	}
	old := layout.Exe + ".old"
	// Still running from an earlier update (Windows): it's moved aside under another name.
	_ = os.Remove(old)
	aside := old
	if _, err := os.Stat(old); err == nil {
		aside = old + "-" + strconv.FormatInt(time.Now().UnixMilli(), 10)
	}
	if err := os.Rename(layout.Exe, aside); err != nil {
		return false, err
	}
	if err := os.Rename(next, layout.Exe); err != nil {
		_ = os.Rename(aside, layout.Exe)
		return false, err
	}
	fmt.Fprintf(out, "Updated to %s.\n", latest.Version)
	if wasRunning {
		if _, err := Start(layout.Exe, layout.LogFile, pipe, 0); err != nil {
			return true, err
		}
		fmt.Fprintln(out, "The engine is running again.")
	}
	// The supervisor from before still runs from it (Windows); the next update removes it.
	_ = os.Remove(old)
	return true, nil
}
