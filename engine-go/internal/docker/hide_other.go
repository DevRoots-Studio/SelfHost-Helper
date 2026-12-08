//go:build !windows

package docker

import "os/exec"

func hide(*exec.Cmd) {}
