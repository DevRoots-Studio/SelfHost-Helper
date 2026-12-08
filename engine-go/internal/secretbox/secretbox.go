// Package secretbox encrypts secrets at rest (02-domain-model "EnvVar / Secret") with
// AES-256-GCM, in the TypeScript engine's format: `v1.<iv>.<tag>.<data>`, each part base64.
package secretbox

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

const version = "v1"
const tagSize = 16

// Box seals and opens secrets with one 32-byte key.
type Box struct{ aead cipher.AEAD }

func New(key []byte) (*Box, error) {
	if len(key) != 32 {
		return nil, errors.New("secret key must be 32 bytes")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Box{aead}, nil
}

func (b *Box) Encrypt(plain string) string {
	iv := make([]byte, b.aead.NonceSize())
	_, _ = rand.Read(iv)
	sealed := b.aead.Seal(nil, iv, []byte(plain), nil)
	data, tag := sealed[:len(sealed)-tagSize], sealed[len(sealed)-tagSize:]
	enc := base64.StdEncoding.EncodeToString
	return strings.Join([]string{version, enc(iv), enc(tag), enc(data)}, ".")
}

func (b *Box) Decrypt(sealed string) (string, error) {
	parts := strings.Split(sealed, ".")
	if len(parts) != 4 || parts[0] != version || parts[1] == "" || parts[2] == "" {
		return "", errors.New("unrecognised secret format")
	}
	dec := base64.StdEncoding.DecodeString
	iv, err1 := dec(parts[1])
	tag, err2 := dec(parts[2])
	data, err3 := dec(parts[3])
	if err := errors.Join(err1, err2, err3); err != nil {
		return "", err
	}
	if len(iv) != b.aead.NonceSize() {
		return "", errors.New("unrecognised secret format")
	}
	plain, err := b.aead.Open(nil, iv, append(data, tag...), nil)
	return string(plain), err
}

// KeyFile is where the key lives when there is no keychain.
const KeyFile = "secret.key"

// KeychainAccount is the keychain entry for a data folder, as the TypeScript engine names it.
func KeychainAccount(dataDir string) string {
	abs, _ := filepath.Abs(dataDir)
	sum := sha256.Sum256([]byte(abs))
	return "secret-key:" + hex.EncodeToString(sum[:])[:16]
}

func decode(value, where string) ([]byte, error) {
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(value))
	if err != nil || len(key) != 32 {
		return nil, fmt.Errorf("the secret key in %s must be 32 bytes, base64", where)
	}
	return key, nil
}

// Loaded is the key and where it came from: "environment", "keychain" or "file".
type Loaded struct {
	Key    []byte
	Source string
}

// Keychain is the part of the OS keychain the key is kept in.
type Keychain interface {
	Get(account string) (string, bool, error)
	Set(account, value string) error
}

// Load finds the key that seals secrets at rest (03-daemon core/secrets), kept apart from the
// database, the way the TypeScript engine does:
//  1. SELFHOST_SECRET_KEY (base64): servers and containers manage it themselves;
//  2. the OS keychain: desktops; an existing key file is moved there, and deleted only once the
//     keychain gives it back;
//  3. <dataDir>/secret.key (owner-only) where there is no keychain.
//
// A key is never replaced: losing it would make every stored secret unreadable. So a new key is
// only made when `hasSecrets` says nothing was sealed yet; else Load fails and says why.
// `kernelKey` is a key the TypeScript engine left in the Linux kernel keyring, moved to the file.
func Load(dataDir, envKey string, kc Keychain, kernelKey func(account string) (string, bool), hasSecrets func() (bool, error)) (Loaded, error) {
	if envKey != "" {
		key, err := decode(envKey, "SELFHOST_SECRET_KEY")
		return Loaded{key, "environment"}, err
	}
	file := filepath.Join(dataDir, KeyFile)
	fromFile, err := readKeyFile(file)
	if err != nil {
		return Loaded{}, err
	}
	account := KeychainAccount(dataDir)
	if kc != nil {
		if loaded, ok := fromKeychain(kc, account, dataDir, file, fromFile); ok {
			return loaded, nil
		}
		// The keychain refused (locked, no permission): fall through to the file.
	}
	if fromFile != nil {
		return Loaded{fromFile, "file"}, nil
	}
	if kernelKey != nil {
		if value, ok := kernelKey(account); ok {
			if key, err := decode(value, "the kernel keyring"); err == nil {
				if err := writeKeyFile(dataDir, file, key); err != nil {
					return Loaded{}, err
				}
				return Loaded{key, "file"}, nil
			}
		}
	}
	if has, err := hasSecrets(); err != nil {
		return Loaded{}, err
	} else if has {
		return Loaded{}, errors.New("this data folder's secrets were sealed with a key this engine can't reach " +
			"(the OS keychain didn't answer, and there's no " + KeyFile + "). Unlock the keychain, or set SELFHOST_SECRET_KEY")
	}
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	if err := writeKeyFile(dataDir, file, key); err != nil {
		return Loaded{}, err
	}
	// Another process may have just created it: use whichever key is there.
	stored, err := readKeyFile(file)
	if err != nil || stored == nil {
		return Loaded{key, "file"}, err
	}
	return Loaded{stored, "file"}, nil
}

func fromKeychain(kc Keychain, account, dataDir, file string, fromFile []byte) (Loaded, bool) {
	stored, ok, err := kc.Get(account)
	if err != nil {
		return Loaded{}, false
	}
	if ok {
		key, err := decode(stored, "the keychain")
		if err != nil {
			return Loaded{}, false
		}
		if fromFile != nil && !bytes.Equal(key, fromFile) {
			// Two different keys: keep both and use the file, whose key matches older data.
			return Loaded{fromFile, "file"}, true
		}
		if fromFile != nil {
			_ = os.Remove(file)
		}
		return Loaded{key, "keychain"}, true
	}
	key := fromFile
	if key == nil {
		key = make([]byte, 32)
		_, _ = rand.Read(key)
	}
	encoded := base64.StdEncoding.EncodeToString(key)
	if kc.Set(account, encoded) != nil {
		return Loaded{}, false
	}
	if back, ok, err := kc.Get(account); err == nil && ok && back == encoded {
		if fromFile != nil {
			_ = os.Remove(file)
		}
		return Loaded{key, "keychain"}, true
	}
	if fromFile == nil {
		if writeKeyFile(dataDir, file, key) != nil {
			return Loaded{}, false
		}
		if stored, err := readKeyFile(file); err == nil && stored != nil {
			key = stored
		}
	}
	return Loaded{key, "file"}, true
}

func readKeyFile(file string) ([]byte, error) {
	raw, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return decode(string(raw), file)
}

// writeKeyFile never overwrites a key another process just created (the caller reads it back).
func writeKeyFile(dataDir, file string, key []byte) error {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, fs.ErrExist) {
		return nil
	}
	if err != nil {
		return err
	}
	_, err = f.WriteString(base64.StdEncoding.EncodeToString(key))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return err
}
