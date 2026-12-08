package remote

import (
	"context"
	"crypto/tls"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
)

// Settings are whether remote access is on, and where it listens.
type Settings struct {
	Enabled bool   `json:"enabled"`
	Host    string `json:"host"`
	Port    int    `json:"port"`
}

var defaults = Settings{Host: "0.0.0.0", Port: 7443}

// State is remote access as the settings page shows it.
type State struct {
	Enabled              bool    `json:"enabled"`
	Host                 string  `json:"host"`
	Port                 int     `json:"port"`
	ManagedByEnvironment bool    `json:"managedByEnvironment"`
	Listening            bool    `json:"listening"`
	Fingerprint          string  `json:"fingerprint"`
	Error                *string `json:"error"`
}

// Fixed is SELFHOST_REMOTE_LISTEN: remote access always on at host:port.
type Fixed struct {
	Host string
	Port int
}

// ParseListen reads SELFHOST_REMOTE_LISTEN: "port" or "host:port" (nil when it's empty).
func ParseListen(value string) (*Fixed, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil, nil
	}
	host, portText := "", value
	if i := strings.LastIndex(value, ":"); i >= 0 {
		host, portText = strings.Trim(value[:i], "[]"), value[i+1:]
	}
	port, err := strconv.Atoi(portText)
	if err != nil || port < 1 || port > 65535 {
		return nil, errors.New("SELFHOST_REMOTE_LISTEN must be a port or host:port, e.g. 0.0.0.0:7443")
	}
	if host == "" {
		host = "0.0.0.0"
	}
	return &Fixed{host, port}, nil
}

// Service is remote access: turned on and off by the owner, the listener kept in line with that.
type Service struct {
	DB      *db.DB
	DataDir string
	Fixed   *Fixed
	// Handler is the engine's API as other computers reach it (network transport, never local).
	Handler http.Handler
	Log     func(string)

	mu        sync.Mutex
	identity  *Identity
	server    *http.Server
	listening bool
	boundPort int
	err       *string
}

func (s *Service) say(line string) {
	if s.Log != nil {
		s.Log(line)
	}
}

func (s *Service) settings(ctx context.Context) (Settings, error) {
	if s.Fixed != nil {
		return Settings{Enabled: true, Host: s.Fixed.Host, Port: s.Fixed.Port}, nil
	}
	out := defaults
	_, all, err := db.WorkspaceSettings(ctx, s.DB)
	if err != nil {
		return out, err
	}
	if raw, ok := all["remoteAccess"]; ok {
		_ = json.Unmarshal(raw, &out)
	}
	return out, nil
}

// tls is the identity, renewed when its certificate is near its end (the key, so the pin, stays).
func (s *Service) tls() (*Identity, error) {
	if s.identity == nil || time.Until(s.identity.NotAfter) < renewBeforeDays*24*time.Hour {
		host, _ := os.Hostname()
		id, err := LoadOrCreate(s.DataDir, time.Now(), []string{host})
		if err != nil {
			return nil, err
		}
		s.identity = id
	}
	return s.identity, nil
}

// Resume starts remote access if it's on.
func (s *Service) Resume(ctx context.Context) error {
	settings, err := s.settings(ctx)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.apply(settings)
	return nil
}

// Shutdown stops listening.
func (s *Service) Shutdown() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.stop()
}

func (s *Service) stop() {
	if s.server != nil {
		_ = s.server.Close()
		s.server = nil
	}
	s.listening = false
}

func (s *Service) apply(settings Settings) {
	s.stop()
	s.boundPort, s.err = 0, nil
	if !settings.Enabled {
		return
	}
	id, err := s.tls()
	if err == nil {
		err = s.listen(settings, id)
	}
	if err != nil {
		msg := err.Error()
		switch {
		case errors.Is(err, syscall.EADDRINUSE) || strings.Contains(msg, "address already in use") || strings.Contains(msg, "Only one usage"):
			msg = fmt.Sprintf("Port %d is already in use. Pick another port.", settings.Port)
		case errors.Is(err, syscall.EACCES) || strings.Contains(msg, "permission denied"):
			msg = fmt.Sprintf("Not allowed to listen on port %d. Pick a port above 1024.", settings.Port)
		}
		s.err = &msg
		s.say("Couldn't start remote access: " + msg)
	}
}

func (s *Service) listen(settings Settings, id *Identity) error {
	listener, err := net.Listen("tcp", net.JoinHostPort(settings.Host, strconv.Itoa(settings.Port)))
	if err != nil {
		return err
	}
	config := &tls.Config{Certificates: []tls.Certificate{id.Certificate}, MinVersion: tls.VersionTLS12, NextProtos: []string{"http/1.1"}}
	server := &http.Server{Handler: s.Handler, ReadHeaderTimeout: 30 * time.Second,
		// A bad handshake (port scanners, a client pinning another key) isn't the engine's problem.
		ErrorLog: log.New(io.Discard, "", 0)}
	s.server, s.listening = server, true
	s.boundPort = listener.Addr().(*net.TCPAddr).Port
	go func() {
		err := server.Serve(tls.NewListener(listener, config))
		s.mu.Lock()
		if s.server == server {
			s.listening = false
			if err != nil && !errors.Is(err, http.ErrServerClosed) {
				msg := err.Error()
				s.err = &msg
			}
		}
		s.mu.Unlock()
	}()
	return nil
}

func (s *Service) view(settings Settings) (State, error) {
	id, err := s.tls()
	if err != nil {
		return State{}, err
	}
	port := settings.Port
	if s.boundPort != 0 {
		port = s.boundPort
	}
	return State{Enabled: settings.Enabled, Host: settings.Host, Port: port, ManagedByEnvironment: s.Fixed != nil,
		Listening: s.listening, Fingerprint: id.Fingerprint, Error: s.err}, nil
}

// Get is remote access's settings and state.
func (s *Service) Get(ctx context.Context) (State, error) {
	settings, err := s.settings(ctx)
	if err != nil {
		return State{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.view(settings)
}

// Update turns remote access on or off, or moves it; owner only. It applies at once.
func (s *Service) Update(ctx context.Context, isOwner bool, enabled bool, host *string, port *int) (State, error) {
	if !isOwner {
		return State{}, &projects.Error{Code: "FORBIDDEN", Message: "Only the owner can change remote access"}
	}
	if s.Fixed != nil {
		return State{}, &projects.Error{Code: "BAD_REQUEST", Message: "Remote access is set by SELFHOST_REMOTE_LISTEN on this machine"}
	}
	next, err := s.settings(ctx)
	if err != nil {
		return State{}, err
	}
	next.Enabled = enabled
	if host != nil {
		next.Host = *host
	}
	if port != nil {
		next.Port = *port
	}
	if err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		id, all, err := db.WorkspaceSettings(ctx, tx)
		if err != nil {
			return err
		}
		if id == "" {
			return &projects.Error{Code: "NOT_FOUND", Message: "Workspace not set up"}
		}
		if all == nil {
			all = map[string]json.RawMessage{}
		}
		all["remoteAccess"], _ = json.Marshal(next)
		return db.SetWorkspaceSettings(ctx, tx, id, all)
	}); err != nil {
		return State{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.apply(next)
	if next.Enabled {
		s.say(fmt.Sprintf("Remote access turned on at %s:%d", next.Host, next.Port))
	} else {
		s.say("Remote access off")
	}
	return s.view(next)
}

// InviteLink is the link an invite carries while remote access is up: where to connect and the
// key to pin (ADR-0010); "" when it's off.
func (s *Service) InviteLink(ctx context.Context, code, address string) (string, error) {
	settings, err := s.settings(ctx)
	if err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.listening || s.boundPort == 0 {
		return "", nil
	}
	id, err := s.tls()
	if err != nil {
		return "", err
	}
	if address == "" {
		name := settings.Host
		if name == "0.0.0.0" || name == "::" {
			name, _ = os.Hostname()
		}
		if strings.Contains(name, ":") {
			name = "[" + name + "]"
		}
		address = fmt.Sprintf("%s:%d", name, s.boundPort)
	}
	q := func(v string) string { return url.QueryEscape(v) }
	return "selfhost://join?code=" + q(code) + "&address=" + q(address) + "&fingerprint=" + q(id.Fingerprint), nil
}
