//go:build !windows

package gitcli

import "os/exec"

func hide(*exec.Cmd) {}
