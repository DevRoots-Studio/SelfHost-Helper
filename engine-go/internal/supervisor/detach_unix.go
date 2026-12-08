//go:build !windows

package supervisor

import "os/exec"

// DetachAttrInJob is DetachAttr: Unix has no jobs to break away from.
func DetachAttrInJob(cmd *exec.Cmd) { DetachAttr(cmd) }
