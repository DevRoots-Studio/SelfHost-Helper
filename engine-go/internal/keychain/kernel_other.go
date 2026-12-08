//go:build !linux

package keychain

// KernelKey is only on Linux.
func KernelKey(string) (string, bool) { return "", false }
