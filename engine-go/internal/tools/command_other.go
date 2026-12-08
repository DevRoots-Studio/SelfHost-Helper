//go:build !windows

package tools

import (
	"context"
	"os/exec"
)

func command(ctx context.Context, file string, args []string) (*exec.Cmd, error) {
	return exec.CommandContext(ctx, file, args...), nil
}
