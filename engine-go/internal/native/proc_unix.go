//go:build !windows

package native

import (
	"os/exec"
	"syscall"
)

// stepProcAttr makes a step its own process group, so cancelling stops its whole tree.
func stepProcAttr(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true} }
