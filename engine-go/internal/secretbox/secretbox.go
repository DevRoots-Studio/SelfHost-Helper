// Package secretbox encrypts secrets at rest (02-domain-model "EnvVar / Secret") with
// AES-256-GCM, in the TypeScript engine's format: `v1.<iv>.<tag>.<data>`, each part base64.
package secretbox

import (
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

// Load finds the key (03-daemon core/secrets): SELFHOST_SECRET_KEY, then <dataDir>/secret.key,
// else a new one in that file. A key is never replaced: losing it makes every secret unreadable.
//
// The OS keychain, which the TypeScript engine prefers on desktops, comes in a later milestone
// (ADR-0060): until then `hasSecrets` refuses to start with a new key when stored secrets exist,
// since they were sealed with a key this engine can't reach.
func Load(dataDir string, envKey string, hasSecrets func() (bool, error)) (Loaded, error) {
	if envKey != "" {
		key, err := decode(envKey, "SELFHOST_SECRET_KEY")
		return Loaded{key, "environment"}, err
	}
	file := filepath.Join(dataDir, KeyFile)
	if raw, err := os.ReadFile(file); err == nil {
		key, err := decode(string(raw), file)
		return Loaded{key, "file"}, err
	} else if !errors.Is(err, fs.ErrNotExist) {
		return Loaded{}, err
	}
	if has, err := hasSecrets(); err != nil {
		return Loaded{}, err
	} else if has {
		return Loaded{}, errors.New("this data folder's secrets were sealed with a key kept in the OS keychain, " +
			"which this engine can't read yet. Set SELFHOST_SECRET_KEY, or run the engine this folder came from")
	}
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return Loaded{}, err
	}
	f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err == nil {
		_, err = f.WriteString(base64.StdEncoding.EncodeToString(key))
		_ = f.Close()
		if err != nil {
			return Loaded{}, err
		}
		return Loaded{key, "file"}, nil
	}
	if !errors.Is(err, fs.ErrExist) {
		return Loaded{}, err
	}
	// Another process just created it: use theirs.
	raw, err := os.ReadFile(file)
	if err != nil {
		return Loaded{}, err
	}
	key, err = decode(string(raw), file)
	return Loaded{key, "file"}, err
}
