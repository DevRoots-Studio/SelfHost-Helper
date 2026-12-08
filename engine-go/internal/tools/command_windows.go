package tools

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
)

var batch = regexp.MustCompile(`(?i)\.(cmd|bat)$`)

// command starts a tool without a console window. Windows can't start .cmd/.bat files without
// cmd.exe (npm.cmd, pnpm.cmd): they run through it, with arguments it can't mangle only.
func command(ctx context.Context, file string, args []string) (*exec.Cmd, error) {
	if !batch.MatchString(file) {
		cmd := exec.CommandContext(ctx, file, args...)
		cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
		return cmd, nil
	}
	parts := append([]string{file}, args...)
	for _, a := range parts {
		if cmdUnsafe.MatchString(a) {
			return nil, fmt.Errorf("refusing to pass %q to %s", a, filepath.Base(file))
		}
	}
	quoted := make([]string, len(parts))
	for i, a := range parts {
		if a == "" || strings.ContainsAny(a, " \t") {
			a = `"` + a + `"`
		}
		quoted[i] = a
	}
	shell := os.Getenv("ComSpec")
	if shell == "" {
		shell = "cmd.exe"
	}
	cmd := exec.CommandContext(ctx, shell)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000,
		CmdLine: `"` + shell + `" /d /s /c "` + strings.Join(quoted, " ") + `"`}
	return cmd, nil
}
