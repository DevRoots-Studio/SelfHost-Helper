package keychain

import (
	"errors"
	"unicode/utf16"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	advapi32  = windows.NewLazySystemDLL("advapi32.dll")
	credRead  = advapi32.NewProc("CredReadW")
	credWrite = advapi32.NewProc("CredWriteW")
	credFree  = advapi32.NewProc("CredFree")
)

const (
	credTypeGeneric       = 1
	credPersistEnterprise = 3 // what the keyring library writes: roams with the user's profile
)

// credential is CREDENTIALW.
type credential struct {
	flags              uint32
	typ                uint32
	targetName         *uint16
	comment            *uint16
	lastWritten        windows.Filetime
	credentialBlobSize uint32
	credentialBlob     *byte
	persist            uint32
	attributeCount     uint32
	attributes         uintptr
	targetAlias        *uint16
	userName           *uint16
}

type credentials struct{}

func open() (Keychain, error) { return credentials{}, nil }

// target is the keyring library's default name: "<user>.<service>".
func target(account string) string { return account + "." + Service }

func (credentials) Get(account string) (string, bool, error) {
	name, err := windows.UTF16PtrFromString(target(account))
	if err != nil {
		return "", false, err
	}
	var c *credential
	if ok, _, err := credRead.Call(uintptr(unsafe.Pointer(name)), credTypeGeneric, 0, uintptr(unsafe.Pointer(&c))); ok == 0 {
		if errors.Is(err, windows.ERROR_NOT_FOUND) {
			return "", false, nil
		}
		return "", false, err
	}
	defer credFree.Call(uintptr(unsafe.Pointer(c)))
	// The value is UTF-16, little-endian.
	blob := unsafe.Slice(c.credentialBlob, c.credentialBlobSize)
	if len(blob)%2 != 0 {
		return "", false, errors.New("the keychain entry isn't text")
	}
	units := make([]uint16, len(blob)/2)
	for i := range units {
		units[i] = uint16(blob[2*i]) | uint16(blob[2*i+1])<<8
	}
	return string(utf16.Decode(units)), true, nil
}

func (credentials) Set(account, value string) error {
	name, err := windows.UTF16PtrFromString(target(account))
	if err != nil {
		return err
	}
	user, err := windows.UTF16PtrFromString(account)
	if err != nil {
		return err
	}
	empty, _ := windows.UTF16PtrFromString("")
	units := utf16.Encode([]rune(value))
	blob := make([]byte, 2*len(units))
	for i, u := range units {
		blob[2*i], blob[2*i+1] = byte(u), byte(u>>8)
	}
	c := credential{typ: credTypeGeneric, targetName: name, comment: empty, targetAlias: empty, userName: user,
		persist: credPersistEnterprise, credentialBlobSize: uint32(len(blob))}
	if len(blob) > 0 {
		c.credentialBlob = &blob[0]
	}
	if ok, _, err := credWrite.Call(uintptr(unsafe.Pointer(&c)), 0); ok == 0 {
		return err
	}
	return nil
}
