//go:build !windows

package workbench

import "os/exec"

func hide(*exec.Cmd) {}
