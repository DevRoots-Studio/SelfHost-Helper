//go:build !windows

package install

import (
	"os/exec"
	"syscall"
)

func hideWindow(*exec.Cmd) {}

func terminate(pid int) { _ = syscall.Kill(pid, syscall.SIGTERM) }

func deleteAfterExit(Layout) {}
