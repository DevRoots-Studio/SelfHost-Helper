//go:build windows

package install

import (
	"os"
	"os/exec"
	"syscall"

	"golang.org/x/sys/windows"
)

func hideWindow(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
}

// terminate ends a process (Windows has no SIGTERM).
func terminate(pid int) {
	if p, err := os.FindProcess(pid); err == nil {
		_ = p.Kill()
	}
}

// deleteAfterExit removes the running executable once this program exits: a running program
// can't delete itself on Windows, so a hidden cmd does it a moment later.
func deleteAfterExit(l Layout) {
	q := func(p string) string { return `"` + p + `"` }
	script := "ping -n 3 127.0.0.1 >nul & del /f /q " + q(l.Exe) + " " + q(l.Exe+".old") + " & rmdir " + q(l.Dir)
	cmd := exec.Command("cmd.exe")
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: windows.CREATE_NO_WINDOW | windows.CREATE_NEW_PROCESS_GROUP,
		// Verbatim: cmd parses its own command line.
		CmdLine: `cmd.exe /d /c ` + script,
	}
	if cmd.Start() == nil {
		_ = cmd.Process.Release()
	}
}
