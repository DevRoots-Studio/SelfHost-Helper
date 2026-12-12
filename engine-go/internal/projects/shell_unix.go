//go:build !windows

package projects

import (
	"os/exec"
	"syscall"
	"time"
)

// shellCommand runs a command line through the shell, in its own process group.
func shellCommand(line string) *exec.Cmd {
	cmd := exec.Command("/bin/sh", "-c", line)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	return cmd
}

// killShell stops a command and everything it started: asked, then forced after 3 s.
func killShell(pid int) {
	_ = syscall.Kill(-pid, syscall.SIGTERM)
	time.AfterFunc(3*time.Second, func() { _ = syscall.Kill(-pid, syscall.SIGKILL) })
}
