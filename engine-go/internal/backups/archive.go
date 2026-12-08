package backups

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"

	"golang.org/x/crypto/scrypt"
	"golang.org/x/text/unicode/norm"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
)

const (
	// Format names a backup file.
	Format        = "selfhost-backup"
	formatVersion = 1
	check         = "selfhost-backup"
	// scrypt cost: ~100 ms and 32 MiB, once per backup or restore.
	kdfN, kdfR, kdfP = 1 << 15, 8, 1
)

// Workspace names the workspace a backup holds.
type Workspace struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// Manifest is what a backup is, without its contents.
type Manifest struct {
	Format        string    `json:"format"`
	FormatVersion int       `json:"formatVersion"`
	EngineVersion string    `json:"engineVersion"`
	SchemaVersion int       `json:"schemaVersion"`
	CreatedAt     int64     `json:"createdAt"`
	Workspace     Workspace `json:"workspace"`
	Trigger       string    `json:"trigger"` // manual | scheduled
}

type kdf struct {
	Name string `json:"name"`
	Salt string `json:"salt"`
	N    int    `json:"N"`
	R    int    `json:"r"`
	P    int    `json:"p"`
}

type file struct {
	Manifest
	KDF    kdf    `json:"kdf"`
	Check  string `json:"check"` // tells a wrong passphrase from a damaged file
	Tables Rows   `json:"tables"`
}

// Reason says why a backup can't be opened.
type Reason string

const (
	NotABackup      Reason = "format"
	Newer           Reason = "newer"
	WrongPassphrase Reason = "passphrase"
)

// Error is a backup that can't be opened, and why.
type Error struct {
	Message string
	Reason  Reason
}

func (e *Error) Error() string { return e.Message }

func boxFor(passphrase string, salt []byte) (*secretbox.Box, error) {
	key, err := scrypt.Key([]byte(norm.NFC.String(passphrase)), salt, kdfN, kdfR, kdfP, 32)
	if err != nil {
		return nil, err
	}
	return secretbox.New(key)
}

// sealed are the values sealed with the engine's key; in a backup, with the passphrase's.
var sealed = []struct {
	table, column string
	when          func(Row) bool
}{
	{"envVars", "value", func(r Row) bool { v, _ := r.get("secret"); return string(v) == "true" }},
	{"tunnels", "token", nil},
	{"serviceAutomation", "webhookSecret", nil},
}

// reseal opens each sealed value with from and seals it with to.
func reseal(rows Rows, from, to *secretbox.Box) (Rows, error) {
	out := Rows{}
	for k, v := range rows {
		out[k] = v
	}
	for _, s := range sealed {
		list := make([]Row, len(rows[s.table]))
		for i, row := range rows[s.table] {
			copied := Row{keys: append([]string(nil), row.keys...), values: map[string]json.RawMessage{}}
			for k, v := range row.values {
				copied.values[k] = v
			}
			list[i] = copied
			raw, ok := row.get(s.column)
			var value string
			// Only strings are sealed: null (and json.Unmarshal's "" for it) stays as it is.
			if !ok || len(raw) == 0 || raw[0] != '"' || json.Unmarshal(raw, &value) != nil || (s.when != nil && !s.when(row)) {
				continue
			}
			plain, err := from.Decrypt(value)
			if err != nil {
				return nil, fmt.Errorf("%s.%s of %s can't be opened: %w", s.table, s.column, idOf(row), err)
			}
			resealed, _ := json.Marshal(to.Encrypt(plain))
			copied.set(s.column, resealed)
		}
		out[s.table] = list
	}
	return out, nil
}

// Pack makes a backup file: the rows, their secrets sealed by the passphrase, gzipped JSON.
func Pack(rows Rows, m Manifest, engine *secretbox.Box, passphrase string) ([]byte, error) {
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return nil, err
	}
	box, err := boxFor(passphrase, salt)
	if err != nil {
		return nil, err
	}
	tables, err := reseal(rows, engine, box)
	if err != nil {
		return nil, err
	}
	m.Format, m.FormatVersion = Format, formatVersion
	raw, err := json.Marshal(file{Manifest: m, KDF: kdf{"scrypt", base64.StdEncoding.EncodeToString(salt), kdfN, kdfR, kdfP},
		Check: box.Encrypt(check), Tables: tables})
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	zw := gzip.NewWriter(&out)
	if _, err := zw.Write(raw); err != nil {
		return nil, err
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

var notABackup = &Error{"That isn't a SelfHost Helper backup file.", NotABackup}

func parse(data []byte) (*file, error) {
	zr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		return nil, notABackup
	}
	raw, err := io.ReadAll(zr)
	if err != nil {
		return nil, notABackup
	}
	var probe struct {
		Tables json.RawMessage `json:"tables"`
	}
	var f file
	if json.Unmarshal(raw, &probe) != nil || len(probe.Tables) == 0 || probe.Tables[0] != '{' {
		return nil, notABackup
	}
	if json.Unmarshal(raw, &f) != nil || f.Format != Format || f.KDF.Salt == "" {
		return nil, notABackup
	}
	if f.FormatVersion > formatVersion {
		return nil, &Error{"This backup was made by a newer SelfHost Helper. Update it first.", Newer}
	}
	return &f, nil
}

// ReadManifest is what a backup is, without its passphrase (for the list).
func ReadManifest(data []byte) (Manifest, error) {
	f, err := parse(data)
	if err != nil {
		return Manifest{}, err
	}
	return f.Manifest, nil
}

// Unpack opens a backup for restoring: it checks it's one, that this engine's schema is at least
// as new, and the passphrase; its rows come back with their secrets sealed by engine.
func Unpack(data []byte, passphrase string, engine *secretbox.Box, schemaVersion int) (Manifest, Rows, error) {
	f, err := parse(data)
	if err != nil {
		return Manifest{}, nil, err
	}
	if f.SchemaVersion > schemaVersion {
		return Manifest{}, nil, &Error{"This backup was made by a newer SelfHost Helper. Update this engine, then restore it.", Newer}
	}
	salt, err := base64.StdEncoding.DecodeString(f.KDF.Salt)
	if err != nil {
		return Manifest{}, nil, notABackup
	}
	box, err := boxFor(passphrase, salt)
	if err != nil {
		return Manifest{}, nil, err
	}
	if opened, err := box.Decrypt(f.Check); err != nil || opened != check {
		return Manifest{}, nil, &Error{"That passphrase doesn't open this backup.", WrongPassphrase}
	}
	rows, err := reseal(f.Tables, box, engine)
	if err != nil {
		return Manifest{}, nil, notABackup
	}
	return f.Manifest, rows, nil
}

func idOf(row Row) string {
	for _, k := range []string{"id", "serviceId"} {
		var id string
		if raw, ok := row.get(k); ok && json.Unmarshal(raw, &id) == nil {
			return id
		}
	}
	return "a row"
}
