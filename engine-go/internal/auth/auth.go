// Package auth pairs devices and keeps sessions (ADR-0008, 07-identity-and-permissions): the
// one-time owner setup code, rotating refresh tokens, and short-lived access tokens in memory.
package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"math/big"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/ids"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/platform"
)

const (
	AccessTokenTTL  = 10 * time.Minute
	RefreshTokenTTL = 90 * 24 * time.Hour
)

// Crockford base32: no I, L, O, U, so codes survive being read aloud or retyped.
const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

// ShortCode is a one-time code `XXXX-XXXX-XXXX` (60 bits).
func ShortCode() string {
	var b strings.Builder
	for i := 0; i < 12; i++ {
		if i == 4 || i == 8 {
			b.WriteByte('-')
		}
		n, _ := rand.Int(rand.Reader, big.NewInt(int64(len(crockford))))
		b.WriteByte(crockford[n.Int64()])
	}
	return b.String()
}

// Token is an opaque 256-bit bearer secret; the prefix makes leaked ones recognisable.
func Token(kind string) string {
	raw := make([]byte, 32)
	_, _ = rand.Read(raw)
	prefix := "shr_"
	if kind == "access" {
		prefix = "sha_"
	}
	return prefix + base64.RawURLEncoding.EncodeToString(raw)
}

// Hash stores high-entropy secrets; a fast hash is fine, there is nothing to brute-force.
func Hash(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

// Principal is who is calling.
type Principal struct{ WorkspaceID, UserID, DeviceID string }

// Error is an auth failure fit for the caller.
type Error struct{ Code, Message string }

func (e *Error) Error() string { return e.Message }

func invalidSession() error { return &Error{"UNAUTHORIZED", "Session expired or revoked"} }

type accessEntry struct {
	Principal
	expiresAt time.Time
}

// Service is device pairing and sessions.
type Service struct {
	db       *db.DB
	codeFile string
	log      func(string)

	mu          sync.Mutex
	tokens      map[string]accessEntry
	setupCode   string
	WorkspaceID string
}

func New(database *db.DB, dataDir string, log func(string)) *Service {
	return &Service{db: database, codeFile: filepath.Join(dataDir, platform.OwnerSetupCodeFile), log: log, tokens: map[string]accessEntry{}}
}

func now() int64 { return time.Now().UnixMilli() }

// Init makes sure the workspace exists; while it has no owner, it issues a fresh setup code
// (each start replaces the last) and publishes it to the log and the data folder.
func (s *Service) Init(ctx context.Context) error {
	ws, err := db.GetWorkspace(ctx, s.db)
	if err != nil {
		return err
	}
	if ws == nil {
		host, _ := os.Hostname()
		id, at := ids.UUIDv7(), now()
		err := s.db.Tx(ctx, func(tx *sql.Tx) error {
			if err := db.CreateWorkspace(ctx, tx, id, host, at); err != nil {
				return err
			}
			for _, r := range contract.DefaultRoles {
				if err := db.InsertRole(ctx, tx, db.Role{ID: ids.UUIDv7(), WorkspaceID: id, Name: r.Name, Color: sql.NullString{String: r.Color, Valid: true},
					Position: r.Position, Permissions: strconv.FormatUint(r.Permissions, 10), CreatedAt: at}); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return err
		}
		if ws, err = db.GetWorkspace(ctx, s.db); err != nil {
			return err
		}
	}
	s.WorkspaceID = ws.ID
	if ws.OwnerUserID.Valid {
		_ = os.Remove(s.codeFile)
		return nil
	}
	code := ShortCode()
	if err := db.SetSetupCodeHash(ctx, s.db, ws.ID, Hash(code)); err != nil {
		return err
	}
	s.mu.Lock()
	s.setupCode = code
	s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(s.codeFile), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(s.codeFile, []byte(code+"\n"), 0o600); err != nil {
		return err
	}
	s.log("No owner yet. Owner setup code: " + code + ` (also shown by "selfhost pair")`)
	return nil
}

// SetupStatus says whether an owner exists, and the code while none does.
func (s *Service) SetupStatus() (bool, *string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.setupCode == "" {
		return true, nil
	}
	code := s.setupCode
	return false, &code
}

// RedeemSetup creates the owner and pairs their device.
func (s *Service) RedeemSetup(ctx context.Context, code, displayName, deviceName, platformName string) (contract.Session, error) {
	at := now()
	userID, deviceID, refresh := ids.UUIDv7(), ids.UUIDv7(), Token("refresh")
	workspaceID := ""
	err := s.db.Tx(ctx, func(tx *sql.Tx) error {
		claimed, err := db.ClaimOwnership(ctx, tx, Hash(code), userID)
		if err != nil || claimed == "" {
			return err
		}
		workspaceID = claimed
		if err := db.InsertUser(ctx, tx, userID, claimed, displayName, at); err != nil {
			return err
		}
		if err := db.InsertDevice(ctx, tx, deviceID, claimed, userID, deviceName, platformName, at); err != nil {
			return err
		}
		if err := db.InsertRefreshToken(ctx, tx, ids.UUIDv7(), claimed, deviceID, Hash(refresh), at, at+RefreshTokenTTL.Milliseconds()); err != nil {
			return err
		}
		return db.AppendAudit(ctx, tx, db.Audit{ID: ids.UUIDv7(), WorkspaceID: claimed, ActorUserID: userID, ActorDevID: deviceID,
			Action: "workspace.owner_claimed", Target: userID, Metadata: map[string]any{"device": deviceName}, At: at})
	})
	if err != nil {
		return contract.Session{}, err
	}
	if workspaceID == "" {
		return contract.Session{}, &Error{"UNAUTHORIZED", "Invalid or already used setup code"}
	}
	s.mu.Lock()
	s.setupCode = ""
	s.mu.Unlock()
	_ = os.Remove(s.codeFile)
	s.log(`Owner "` + displayName + `" paired device "` + deviceName + `"`)
	return s.session(Principal{workspaceID, userID, deviceID}, refresh, at), nil
}

// RedeemInvite joins the workspace with an invite: creates the member with the invite's roles
// (those still existing) and pairs their device (ADR-0008).
func (s *Service) RedeemInvite(ctx context.Context, code, displayName, deviceName, platformName string) (contract.Session, error) {
	at := now()
	userID, deviceID, refresh := ids.UUIDv7(), ids.UUIDv7(), Token("refresh")
	workspaceID := ""
	err := s.db.Tx(ctx, func(tx *sql.Tx) error {
		inviteID, ws, roleIDs, err := db.ClaimInvite(ctx, tx, Hash(code), userID, at)
		if err != nil || ws == "" {
			return err
		}
		workspaceID = ws
		roles, err := db.GetRoles(ctx, tx, ws, roleIDs)
		if err != nil {
			return err
		}
		if err := db.InsertUser(ctx, tx, userID, ws, displayName, at); err != nil {
			return err
		}
		if err := db.InsertDevice(ctx, tx, deviceID, ws, userID, deviceName, platformName, at); err != nil {
			return err
		}
		if err := db.InsertRefreshToken(ctx, tx, ids.UUIDv7(), ws, deviceID, Hash(refresh), at, at+RefreshTokenTTL.Milliseconds()); err != nil {
			return err
		}
		if err := db.AppendAudit(ctx, tx, db.Audit{ID: ids.UUIDv7(), WorkspaceID: ws, ActorUserID: userID, ActorDevID: deviceID,
			Action: "member.joined", Target: userID, Metadata: map[string]any{"inviteId": inviteID, "device": deviceName}, At: at}); err != nil {
			return err
		}
		kept := make([]string, 0, len(roles))
		for _, r := range roles {
			kept = append(kept, r.ID)
		}
		return db.SetMemberRoles(ctx, tx, ws, userID, kept)
	})
	if err != nil {
		return contract.Session{}, err
	}
	if workspaceID == "" {
		return contract.Session{}, &Error{"UNAUTHORIZED", "This invite doesn't work anymore: it was already used, revoked, or it expired. Ask for a new link."}
	}
	s.log(`"` + displayName + `" joined with an invite on device "` + deviceName + `"`)
	return s.session(Principal{workspaceID, userID, deviceID}, refresh, at), nil
}

// RevokeUser ends a removed member's access tokens now.
func (s *Service) RevokeUser(userID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for h, e := range s.tokens {
		if e.UserID == userID {
			delete(s.tokens, h)
		}
	}
}

// RevokeDevice ends a revoked device's access tokens now.
func (s *Service) RevokeDevice(deviceID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for h, e := range s.tokens {
		if e.DeviceID == deviceID {
			delete(s.tokens, h)
		}
	}
}

// SignInLocally signs the owner back in on the engine's own computer (ADR-0039), for when the
// app lost its saved token. The owner's device of that id gets a fresh session; a revoked one,
// or another member's, is refused. Without an id, a new owner device is paired.
func (s *Service) SignInLocally(ctx context.Context, deviceID, deviceName, platformName string) (contract.Session, bool, error) {
	at := now()
	refresh := Token("refresh")
	var p Principal
	refused, newDevice := false, false
	err := s.db.Tx(ctx, func(tx *sql.Tx) error {
		ws, err := db.GetWorkspace(ctx, tx)
		if err != nil || ws == nil || !ws.OwnerUserID.Valid {
			return err
		}
		ownerID := ws.OwnerUserID.String
		owner, err := db.GetUser(ctx, tx, ws.ID, ownerID)
		if err != nil || owner == nil || owner.DisabledAt.Valid {
			return err
		}
		var known *db.Device
		if deviceID != "" {
			if known, err = db.GetDevice(ctx, tx, ws.ID, deviceID); err != nil {
				return err
			}
		}
		if known != nil && (known.RevokedAt.Valid || known.UserID != ownerID) {
			refused = true
			return nil
		}
		p = Principal{ws.ID, ownerID, ids.UUIDv7()}
		if known != nil {
			p.DeviceID = known.ID
			if err := db.ExpireRefreshTokens(ctx, tx, ws.ID, known.ID, at); err != nil {
				return err
			}
		} else {
			newDevice = true
			if err := db.InsertDevice(ctx, tx, p.DeviceID, ws.ID, ownerID, deviceName, platformName, at); err != nil {
				return err
			}
		}
		if err := db.InsertRefreshToken(ctx, tx, ids.UUIDv7(), ws.ID, p.DeviceID, Hash(refresh), at, at+RefreshTokenTTL.Milliseconds()); err != nil {
			return err
		}
		if err := db.TouchDevice(ctx, tx, ws.ID, p.DeviceID, at); err != nil {
			return err
		}
		return db.AppendAudit(ctx, tx, db.Audit{ID: ids.UUIDv7(), WorkspaceID: ws.ID, ActorUserID: ownerID, ActorDevID: p.DeviceID,
			Action: "device.signed_in_locally", Target: p.DeviceID,
			Metadata: map[string]any{"device": deviceName, "newDevice": newDevice}, At: at})
	})
	if err != nil {
		return contract.Session{}, false, err
	}
	if refused {
		return contract.Session{}, false, &Error{"UNAUTHORIZED", "This device was signed out of the engine"}
	}
	if p.UserID == "" {
		return contract.Session{}, false, &Error{"UNAUTHORIZED", "This engine has no owner to sign in as"}
	}
	s.log(`The owner signed in again on this computer (device "` + deviceName + `")`)
	return s.session(p, refresh, at), newDevice, nil
}

// Refresh exchanges a refresh token for a new session; the refresh token rotates, and one used
// twice means someone has a copy, so the device is cut off.
func (s *Service) Refresh(ctx context.Context, refresh string) (contract.Session, error) {
	at := now()
	t, err := db.FindRefreshToken(ctx, s.db, Hash(refresh))
	if err != nil {
		return contract.Session{}, err
	}
	if t == nil {
		return contract.Session{}, invalidSession()
	}
	if t.RotatedAt.Valid {
		s.revokeForReuse(ctx, t, at)
		return contract.Session{}, invalidSession()
	}
	if t.ExpiresAt <= at || t.DeviceRevokedAt.Valid || t.UserDisabledAt.Valid {
		return contract.Session{}, invalidSession()
	}
	next := Token("refresh")
	rotated := false
	err = s.db.Tx(ctx, func(tx *sql.Tx) error {
		ok, err := db.MarkRotated(ctx, tx, t.ID, at)
		if err != nil || !ok {
			return err
		}
		rotated = true
		if err := db.InsertRefreshToken(ctx, tx, ids.UUIDv7(), t.WorkspaceID, t.DeviceID, Hash(next), at, at+RefreshTokenTTL.Milliseconds()); err != nil {
			return err
		}
		return db.TouchDevice(ctx, tx, t.WorkspaceID, t.DeviceID, at)
	})
	if err != nil {
		return contract.Session{}, err
	}
	if !rotated {
		s.revokeForReuse(ctx, t, at)
		return contract.Session{}, invalidSession()
	}
	return s.session(Principal{t.WorkspaceID, t.UserID, t.DeviceID}, next, at), nil
}

func (s *Service) revokeForReuse(ctx context.Context, t *db.RefreshToken, at int64) {
	s.mu.Lock()
	for h, e := range s.tokens {
		if e.DeviceID == t.DeviceID {
			delete(s.tokens, h)
		}
	}
	s.mu.Unlock()
	_ = s.db.Tx(ctx, func(tx *sql.Tx) error {
		if err := db.RevokeDevice(ctx, tx, t.WorkspaceID, t.DeviceID, at); err != nil {
			return err
		}
		return db.AppendAudit(ctx, tx, db.Audit{ID: ids.UUIDv7(), WorkspaceID: t.WorkspaceID, ActorUserID: t.UserID, ActorDevID: t.DeviceID,
			Action: "device.revoked", Target: t.DeviceID, Metadata: map[string]any{"reason": "refresh_token_reuse"}, At: at})
	})
	s.log("Device " + t.DeviceID + " revoked: a refresh token was used twice")
}

func (s *Service) session(p Principal, refresh string, at int64) contract.Session {
	access := Token("access")
	expires := time.Now().Add(AccessTokenTTL)
	s.mu.Lock()
	for h, e := range s.tokens { // sweep
		if !e.expiresAt.After(time.Now()) {
			delete(s.tokens, h)
		}
	}
	s.tokens[Hash(access)] = accessEntry{p, expires}
	s.mu.Unlock()
	return contract.Session{
		WorkspaceID: p.WorkspaceID, UserID: p.UserID, DeviceID: p.DeviceID,
		AccessToken: access, AccessTokenExpiresAt: expires.UnixMilli(),
		RefreshToken: refresh, RefreshTokenExpiresAt: at + RefreshTokenTTL.Milliseconds(),
	}
}

// Authenticate resolves a bearer access token.
func (s *Service) Authenticate(token string) (Principal, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := Hash(token)
	e, ok := s.tokens[h]
	if !ok {
		return Principal{}, false
	}
	if !e.expiresAt.After(time.Now()) {
		delete(s.tokens, h)
		return Principal{}, false
	}
	return e.Principal, true
}

// Member is a principal's standing in the workspace.
type Member struct {
	IsOwner       bool
	Permissions   uint64
	DisplayName   string
	WorkspaceName string
}

// PermissionsOf works out effective workspace permissions (ADR-0009).
func (s *Service) PermissionsOf(ctx context.Context, p Principal) (Member, error) {
	ws, err := db.GetWorkspace(ctx, s.db)
	if err != nil {
		return Member{}, err
	}
	user, err := db.GetUser(ctx, s.db, p.WorkspaceID, p.UserID)
	if err != nil {
		return Member{}, err
	}
	if ws == nil || ws.ID != p.WorkspaceID || user == nil || user.DisabledAt.Valid {
		return Member{}, invalidSession()
	}
	bits, err := db.MemberRolePermissions(ctx, s.db, p.WorkspaceID, p.UserID)
	if err != nil {
		return Member{}, err
	}
	roles := make([]uint64, len(bits))
	for i, b := range bits {
		roles[i] = contract.ParsePermissions(b)
	}
	isOwner := ws.OwnerUserID.Valid && ws.OwnerUserID.String == p.UserID
	return Member{isOwner, contract.BasePermissions(isOwner, roles), user.DisplayName, ws.Name}, nil
}

// ErrNoWorkspace is returned before Init ran.
var ErrNoWorkspace = errors.New("auth: Init has not run")
