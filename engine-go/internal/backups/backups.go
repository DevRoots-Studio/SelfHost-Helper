package backups

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/unicode/norm"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/automation"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
)

const ext = ".selfhost-backup"

// Name is a backup's file name.
var Name = regexp.MustCompile(`^[\w.-]+\.selfhost-backup$`)

var dailyAt = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)

// Backup is a backup file the engine keeps.
type Backup struct {
	Name          string `json:"name"`
	Size          int64  `json:"size"`
	CreatedAt     int64  `json:"createdAt"`
	Trigger       string `json:"trigger"`
	EngineVersion string `json:"engineVersion"`
}

// Settings are when backups are made and how many are kept.
type Settings struct {
	DailyAt *string `json:"dailyAt"` // "HH:MM" in the engine's time zone; nil: only by hand
	Keep    int     `json:"keep"`
}

// Valid reports whether these are settings the contract allows.
func (s Settings) Valid() bool {
	return (s.DailyAt == nil || dailyAt.MatchString(*s.DailyAt)) && s.Keep >= 1 && s.Keep <= 365
}

// State is the backups page.
type State struct {
	Settings      Settings `json:"settings"`
	HasPassphrase bool     `json:"hasPassphrase"`
	TimeZone      string   `json:"timeZone"`
	NextRunAt     *int64   `json:"nextRunAt"`
	LastError     *string  `json:"lastError"`
	Backups       []Backup `json:"backups"`
}

// stored is settings.backups in the workspace's row, as the TypeScript engine keeps it.
type stored struct {
	DailyAt    *string `json:"dailyAt,omitempty"`
	Keep       *int    `json:"keep,omitempty"`
	Passphrase string  `json:"passphrase,omitempty"` // sealed with the engine's key
	LastError  *string `json:"lastError,omitempty"`
}

// Stopper stops an app's processes.
type Stopper interface {
	Stop(s *db.ServiceRow) error
}

// Service is workspace backups (ADR-0051): made by hand or daily, kept in <dataDir>/backups,
// restored from there or from an uploaded file.
type Service struct {
	DB            *db.DB
	Secrets       *secretbox.Box
	Runner        Stopper
	DataDir       string
	EngineVersion string
	TimeZone      func() string
	Location      *time.Location
	// Restart shuts the engine down after a restore, so it starts on the restored data.
	Restart func()
	Now     func() time.Time
	Log     func(string)

	serial    sync.Mutex // one backup or restore at a time
	mu        sync.Mutex
	timer     *time.Timer
	nextRunAt *int64
	stopped   bool
}

func fail(code, msg string) error { return &projects.Error{Code: code, Message: msg} }

func (s *Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

func (s *Service) loc() *time.Location {
	if s.Location != nil {
		return s.Location
	}
	return time.Local
}

func (s *Service) dir() string { return filepath.Join(s.DataDir, "backups") }

func (s *Service) workspace(ctx context.Context) (*db.Workspace, error) {
	ws, err := db.GetWorkspace(ctx, s.DB)
	if err != nil {
		return nil, err
	}
	if ws == nil {
		return nil, fail("PRECONDITION_FAILED", "This engine has no workspace yet.")
	}
	return ws, nil
}

func (s *Service) stored(ctx context.Context) (stored, error) {
	if _, err := s.workspace(ctx); err != nil {
		return stored{}, err
	}
	_, settings, err := db.WorkspaceSettings(ctx, s.DB)
	if err != nil {
		return stored{}, err
	}
	var out stored
	if raw, ok := settings["backups"]; ok {
		_ = json.Unmarshal(raw, &out)
	}
	return out, nil
}

// save merges a change into settings.backups, keeping fields this engine doesn't know.
func (s *Service) save(ctx context.Context, patch map[string]any) error {
	return s.DB.Tx(ctx, func(tx *sql.Tx) error {
		id, settings, err := db.WorkspaceSettings(ctx, tx)
		if err != nil || id == "" {
			return err
		}
		current := map[string]json.RawMessage{}
		if raw, ok := settings["backups"]; ok {
			_ = json.Unmarshal(raw, &current)
		}
		for k, v := range patch {
			raw, _ := json.Marshal(v)
			current[k] = raw
		}
		raw, _ := json.Marshal(current)
		if settings == nil {
			settings = map[string]json.RawMessage{}
		}
		settings["backups"] = raw
		return db.SetWorkspaceSettings(ctx, tx, id, settings)
	})
}

func settingsOf(st stored) Settings {
	out := Settings{DailyAt: st.DailyAt, Keep: 7}
	if st.Keep != nil {
		out.Keep = *st.Keep
	}
	if !out.Valid() {
		return Settings{Keep: 7}
	}
	return out
}

func (s *Service) audit(ctx context.Context, c *projects.Caller, action, target string, meta map[string]any) error {
	ws, err := s.workspace(ctx)
	if err != nil {
		return err
	}
	a := db.Audit{ID: ids.UUIDv7(), WorkspaceID: ws.ID, Action: action, Target: target, Metadata: meta, At: s.now().UnixMilli()}
	if c != nil {
		a.ActorUserID, a.ActorDevID = c.UserID, c.DeviceID
	}
	return db.AppendAudit(ctx, s.DB, a)
}

// Get is the backups page.
func (s *Service) Get(ctx context.Context) (State, error) {
	st, err := s.stored(ctx)
	if err != nil {
		return State{}, err
	}
	zone := "UTC"
	if s.TimeZone != nil {
		zone = s.TimeZone()
	}
	s.mu.Lock()
	next := s.nextRunAt
	s.mu.Unlock()
	return State{Settings: settingsOf(st), HasPassphrase: st.Passphrase != "", TimeZone: zone, NextRunAt: next,
		LastError: st.LastError, Backups: s.list()}, nil
}

// SetSettings changes when backups are made and how many are kept.
func (s *Service) SetSettings(ctx context.Context, c projects.Caller, settings Settings) (State, error) {
	if err := s.save(ctx, map[string]any{"dailyAt": settings.DailyAt, "keep": settings.Keep, "lastError": nil}); err != nil {
		return State{}, err
	}
	if err := s.audit(ctx, &c, "backups.settings_changed", "backups", map[string]any{"dailyAt": settings.DailyAt, "keep": settings.Keep}); err != nil {
		return State{}, err
	}
	s.Schedule(ctx)
	return s.Get(ctx)
}

// SetPassphrase sets the passphrase backups are sealed with; it's kept sealed, never given back.
func (s *Service) SetPassphrase(ctx context.Context, c projects.Caller, passphrase string) (State, error) {
	if err := s.save(ctx, map[string]any{"passphrase": s.Secrets.Encrypt(passphrase)}); err != nil {
		return State{}, err
	}
	if err := s.audit(ctx, &c, "backups.passphrase_changed", "backups", nil); err != nil {
		return State{}, err
	}
	return s.Get(ctx)
}

var nonWord = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

func slug(name string) string {
	out := strings.Trim(nonWord.ReplaceAllString(norm.NFKD.String(name), "-"), "-")
	out = strings.ToLower(out)
	if len(out) > 40 {
		out = out[:40]
	}
	if out == "" {
		return "workspace"
	}
	return out
}

func stamp(t time.Time) string { return t.UTC().Format("20060102-150405") }

// Create makes a backup now (c is nil for a scheduled one).
func (s *Service) Create(ctx context.Context, c *projects.Caller, trigger string) (Backup, error) {
	s.serial.Lock()
	defer s.serial.Unlock()
	st, err := s.stored(ctx)
	if err != nil {
		return Backup{}, err
	}
	if st.Passphrase == "" {
		return Backup{}, fail("PRECONDITION_FAILED", "Set a backup passphrase first: backups are sealed with it.")
	}
	passphrase, err := s.Secrets.Decrypt(st.Passphrase)
	if err != nil {
		return Backup{}, err
	}
	ws, err := s.workspace(ctx)
	if err != nil {
		return Backup{}, err
	}
	created := s.now()
	rows, err := Read(ctx, s.DB)
	if err != nil {
		return Backup{}, err
	}
	data, err := Pack(rows, Manifest{EngineVersion: s.EngineVersion, SchemaVersion: db.SchemaVersion(), CreatedAt: created.UnixMilli(),
		Workspace: Workspace{ws.ID, ws.Name}, Trigger: trigger}, s.Secrets, passphrase)
	if err != nil {
		return Backup{}, err
	}
	if err := os.MkdirAll(s.dir(), 0o700); err != nil {
		return Backup{}, err
	}
	name := slug(ws.Name) + "-" + stamp(created) + ext
	file := filepath.Join(s.dir(), name)
	if err := os.WriteFile(file+".tmp", data, 0o600); err != nil {
		return Backup{}, err
	}
	if err := os.Rename(file+".tmp", file); err != nil {
		return Backup{}, err
	}
	if err := s.audit(ctx, c, "backups.created", name, map[string]any{"trigger": trigger, "size": len(data)}); err != nil {
		return Backup{}, err
	}
	s.prune(settingsOf(st).Keep)
	return Backup{Name: name, Size: int64(len(data)), CreatedAt: created.UnixMilli(), Trigger: trigger, EngineVersion: s.EngineVersion}, nil
}

func (s *Service) path(name string) (string, error) {
	if !Name.MatchString(name) {
		return "", fail("BAD_REQUEST", "Not a backup's name")
	}
	return filepath.Join(s.dir(), name), nil
}

func (s *Service) read(name string) ([]byte, error) {
	file, err := s.path(name)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, fail("NOT_FOUND", "That backup isn't there anymore.")
	}
	return data, err
}

// Download is a backup's file, base64.
func (s *Service) Download(name string) (map[string]string, error) {
	data, err := s.read(name)
	if err != nil {
		return nil, err
	}
	return map[string]string{"name": name, "content": base64.StdEncoding.EncodeToString(data)}, nil
}

// Remove deletes a backup.
func (s *Service) Remove(ctx context.Context, c projects.Caller, name string) (map[string]string, error) {
	file, err := s.path(name)
	if err != nil {
		return nil, err
	}
	if err := os.Remove(file); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	return map[string]string{"name": name}, s.audit(ctx, &c, "backups.deleted", name, nil)
}

// Restore replaces the whole workspace with a backup. Everything is checked before anything
// changes; then every app stops, the tables are replaced, and the engine shuts down so its next
// start runs on the restored data.
func (s *Service) Restore(ctx context.Context, c projects.Caller, name string, content *string, passphrase string) (map[string]any, error) {
	s.serial.Lock()
	defer s.serial.Unlock()
	var data []byte
	switch {
	case name != "":
		var err error
		if data, err = s.read(name); err != nil {
			return nil, err
		}
	case content != nil && *content != "":
		// As lenient as Node's Buffer.from(…, "base64"): what isn't a backup is refused below.
		trimmed := strings.TrimRight(strings.TrimSpace(*content), "=")
		if data, _ = base64.RawStdEncoding.DecodeString(trimmed); data == nil {
			data = []byte{}
		}
	}
	if data == nil {
		return nil, fail("BAD_REQUEST", "Choose a backup to restore.")
	}
	manifest, rows, err := Unpack(data, passphrase, s.Secrets, db.SchemaVersion())
	var be *Error
	if errors.As(err, &be) {
		code := "PRECONDITION_FAILED"
		if be.Reason == NotABackup {
			code = "BAD_REQUEST"
		}
		return nil, fail(code, be.Message)
	}
	if err != nil {
		return nil, err
	}
	// Every app stops first: their processes belong to the workspace being replaced.
	ws, err := s.workspace(ctx)
	if err != nil {
		return nil, err
	}
	services, err := db.ListServices(ctx, s.DB, ws.ID, "")
	if err != nil {
		return nil, err
	}
	for i := range services {
		if s.Runner == nil {
			break
		}
		if err := s.Runner.Stop(&services[i]); err != nil && s.Log != nil {
			s.Log("Couldn't stop " + services[i].ID + " before restoring: " + err.Error())
		}
	}
	if err := s.DB.Tx(ctx, func(tx *sql.Tx) error { return Replace(ctx, tx, rows) }); err != nil {
		return nil, err
	}
	_ = s.audit(ctx, &c, "backups.restored", manifest.Workspace.Name, map[string]any{"createdAt": manifest.CreatedAt, "engineVersion": manifest.EngineVersion})
	if s.Log != nil {
		s.Log("Restored the backup of " + manifest.Workspace.Name + "; restarting.")
	}
	// Answer first, then shut down; the next start reconciles apps with the restored data.
	if s.Restart != nil {
		time.AfterFunc(300*time.Millisecond, s.Restart)
	}
	return map[string]any{"workspace": manifest.Workspace.Name, "restartsEngine": true}, nil
}

func (s *Service) list() []Backup {
	entries, err := os.ReadDir(s.dir())
	if err != nil {
		return []Backup{}
	}
	out := []Backup{}
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ext) {
			continue
		}
		data, err := os.ReadFile(filepath.Join(s.dir(), e.Name()))
		if err != nil {
			continue
		}
		m, err := ReadManifest(data)
		if err != nil {
			continue // not a readable backup: not listed
		}
		out = append(out, Backup{Name: e.Name(), Size: int64(len(data)), CreatedAt: m.CreatedAt, Trigger: m.Trigger, EngineVersion: m.EngineVersion})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out
}

func (s *Service) prune(keep int) {
	all := s.list()
	for _, old := range all[min(keep, len(all)):] {
		_ = os.Remove(filepath.Join(s.dir(), old.Name))
	}
}

// NextDaily is the next time it's hh:mm on this computer's clock, after now.
func NextDaily(at string, now time.Time, loc *time.Location) int64 {
	var h, m int
	_, _ = fmt.Sscanf(at, "%d:%d", &h, &m)
	local := now.In(loc)
	next := automation.LocalTime(local.Year(), local.Month(), local.Day(), h, m, loc)
	if next <= now.UnixMilli() {
		next = automation.LocalTime(local.Year(), local.Month(), local.Day()+1, h, m, loc)
	}
	return next
}

// Schedule (re)plans the daily backup.
func (s *Service) Schedule(ctx context.Context) {
	s.mu.Lock()
	if s.timer != nil {
		s.timer.Stop()
		s.timer = nil
	}
	s.nextRunAt = nil
	stopped := s.stopped
	s.mu.Unlock()
	if stopped {
		return
	}
	st, err := s.stored(ctx)
	if err != nil {
		return // no workspace yet
	}
	settings := settingsOf(st)
	if settings.DailyAt == nil {
		return
	}
	at := NextDaily(*settings.DailyAt, s.now(), s.loc())
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.stopped {
		return
	}
	s.nextRunAt = &at
	s.timer = time.AfterFunc(time.Duration(at-s.now().UnixMilli())*time.Millisecond, func() {
		ctx := context.Background()
		if _, err := s.Create(ctx, nil, "scheduled"); err != nil {
			if s.Log != nil {
				s.Log("Scheduled backup failed: " + err.Error())
			}
			_ = s.save(ctx, map[string]any{"lastError": err.Error()})
		} else {
			_ = s.save(ctx, map[string]any{"lastError": nil})
		}
		s.Schedule(ctx)
	})
}

// Stop cancels the daily backup.
func (s *Service) Stop() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stopped = true
	if s.timer != nil {
		s.timer.Stop()
		s.timer = nil
	}
}
