// Package install is `selfhost start | stop | install | uninstall | update` (ADR-0059): the
// engine installs itself per user, starts at login, runs in the background and updates itself
// from signed releases. Nothing here needs an administrator.
package install

import (
	"os"
	"runtime"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/platform"
)

// Layout is where the engine installs, per user: it runs this person's apps with their tools,
// files and keychain, so it never needs an administrator.
//
//   - Windows: %LOCALAPPDATA%\Programs\SelfHost Engine\selfhost.exe, added to the user's PATH.
//   - macOS and Linux: ~/.local/bin/selfhost, the per-user programs folder most shells already
//     have on PATH.
//
// The engine's log is engine.log in its data folder, readable by this user only: it can hold the
// owner setup code.
type Layout struct{ Dir, Exe, DataDir, LogFile string }

// LayoutFor is the layout on an OS (Go's GOOS), with paths in that OS's form.
func LayoutFor(goos, home, localAppData, dataDir string) Layout {
	sep := "/"
	if goos == "windows" {
		sep = `\`
	}
	join := func(parts ...string) string {
		for i := range parts[1:] {
			parts[i+1] = strings.Trim(parts[i+1], sep)
		}
		parts[0] = strings.TrimRight(parts[0], sep)
		return strings.Join(parts, sep)
	}
	l := Layout{DataDir: dataDir, LogFile: join(dataDir, "engine.log")}
	if goos == "windows" {
		if localAppData == "" {
			localAppData = join(home, "AppData", "Local")
		}
		l.Dir = join(localAppData, "Programs", "SelfHost Engine")
		l.Exe = join(l.Dir, "selfhost.exe")
		return l
	}
	l.Dir = join(home, ".local", "bin")
	l.Exe = join(l.Dir, "selfhost")
	return l
}

// ThisLayout is this computer's layout.
func ThisLayout() Layout {
	home, _ := os.UserHomeDir()
	return LayoutFor(runtime.GOOS, home, platform.Env("LOCALAPPDATA"), platform.DataDir())
}
