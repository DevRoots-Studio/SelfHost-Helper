//go:build !windows

package domains

import (
	"os/exec"
	"syscall"
)

func hide(*exec.Cmd) {}

func terminate(cmd *exec.Cmd) { _ = cmd.Process.Signal(syscall.SIGTERM) }
