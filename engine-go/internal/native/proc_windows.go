//go:build windows

package native

import (
	"os/exec"
	"syscall"

	"golang.org/x/sys/windows"
)

// stepProcAttr runs a step without a console window.
func stepProcAttr(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
}
