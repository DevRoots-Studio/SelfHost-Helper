// Package keychain keeps the engine's secret key in the OS keychain, in the same entries the
// TypeScript engine's keyring library writes (service "SelfHost Helper"), so a data folder moves
// between the two engines: Windows Credential Manager, the macOS Keychain, and on Linux the
// Secret Service.
package keychain

import "errors"

// Service is the keychain service every entry is filed under.
const Service = "SelfHost Helper"

// ErrUnavailable means there is no keychain to use here (a server without Secret Service, an SSH
// session without the login keychain).
var ErrUnavailable = errors.New("no OS keychain")

// Keychain is the part of an OS keychain the engine uses.
type Keychain interface {
	// Get is an entry's value; ok is false when there is none.
	Get(account string) (value string, ok bool, err error)
	Set(account, value string) error
}

// System is the OS keychain, or nil where there is none.
func System() Keychain {
	k, err := open()
	if err != nil {
		return nil
	}
	// Reaching it fails when no keychain service answers.
	if _, _, err := k.Get("probe"); err != nil {
		return nil
	}
	return k
}
