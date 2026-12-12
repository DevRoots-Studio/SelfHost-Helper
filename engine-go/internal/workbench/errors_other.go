//go:build !windows

package workbench

func isSharingViolation(error) bool { return false }
