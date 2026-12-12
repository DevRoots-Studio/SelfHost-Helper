package auth

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
)

func TestSetupRedeemRefreshAndReuse(t *testing.T) {
	ctx := context.Background()
	dir := t.TempDir()
	database, err := db.Open(filepath.Join(dir, "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	s := New(database, dir, func(string) {})
	if err := s.Init(ctx); err != nil {
		t.Fatal(err)
	}
	claimed, code := s.SetupStatus()
	if claimed || code == nil || !regexp.MustCompile(`^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$`).MatchString(*code) {
		t.Fatal(claimed, code)
	}
	file, _ := os.ReadFile(filepath.Join(dir, "owner-setup-code"))
	if strings.TrimSpace(string(file)) != *code {
		t.Fatal("code file")
	}
	if _, err := s.RedeemSetup(ctx, "AAAA-BBBB-CCCC", "Me", "pc", "linux"); err == nil {
		t.Fatal("wrong code accepted")
	}
	session, err := s.RedeemSetup(ctx, *code, "Me", "pc", "linux")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(session.AccessToken, "sha_") || !strings.HasPrefix(session.RefreshToken, "shr_") {
		t.Fatal(session)
	}
	if _, err := s.RedeemSetup(ctx, *code, "Me", "pc", "linux"); err == nil {
		t.Fatal("code used twice")
	}
	if _, err := os.Stat(filepath.Join(dir, "owner-setup-code")); err == nil {
		t.Fatal("code file left behind")
	}
	p, ok := s.Authenticate(session.AccessToken)
	if !ok || p.UserID != session.UserID {
		t.Fatal("access token")
	}
	m, err := s.PermissionsOf(ctx, p)
	if err != nil || !m.IsOwner || m.Permissions != contract.AllPermissions {
		t.Fatal(m, err)
	}
	next, err := s.Refresh(ctx, session.RefreshToken)
	if err != nil {
		t.Fatal(err)
	}
	// The used token comes back: the device is cut off, its new token too.
	if _, err := s.Refresh(ctx, session.RefreshToken); err == nil {
		t.Fatal("reuse accepted")
	}
	if _, err := s.Refresh(ctx, next.RefreshToken); err == nil {
		t.Fatal("revoked device refreshed")
	}
	if _, ok := s.Authenticate(next.AccessToken); ok {
		t.Fatal("revoked device's access token works")
	}

	// A restart with an owner issues no code.
	again := New(database, dir, func(string) {})
	_ = again.Init(ctx)
	if claimed, _ := again.SetupStatus(); !claimed {
		t.Fatal("owner forgotten")
	}
}
