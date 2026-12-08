//go:build !windows

package tunnels

import (
	"os/exec"
	"syscall"
)

func hide(*exec.Cmd) {}

func terminate(cmd *exec.Cmd) { _ = cmd.Process.Signal(syscall.SIGTERM) }
