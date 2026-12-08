//go:build !windows

package supervisor

import (
	"os/exec"
	"syscall"
)

// appProcAttr gives an app its own process group, so its whole tree can be signalled.
func appProcAttr(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }

// SignalTree signals a process group: SIGTERM to ask, SIGKILL to force (08-execution).
func SignalTree(pid int, force bool) bool {
	sig := syscall.SIGTERM
	if force {
		sig = syscall.SIGKILL
	}
	return syscall.Kill(-pid, sig) == nil
}

// DetachAttr starts a program in its own session, so it outlives the one starting it.
func DetachAttr(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }

// Alive reports whether a process exists.
func Alive(pid int) bool {
	err := syscall.Kill(pid, 0)
	return err == nil || err == syscall.EPERM
}
