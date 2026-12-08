//go:build !windows

package download

import "os/exec"

func hide(*exec.Cmd) {}
