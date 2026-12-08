//go:build !windows

package platform

import (
	"context"
	"fmt"
	"io/fs"
	"net"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

func ownedByMe(info fs.FileInfo) bool {
	st, ok := info.Sys().(*syscall.Stat_t)
	return ok && int(st.Uid) == os.Getuid()
}

// Dial connects to a unix socket.
func Dial(ctx context.Context, path string) (net.Conn, error) {
	var d net.Dialer
	return d.DialContext(ctx, "unix", path)
}

// IsListening reports whether something accepts connections on the socket.
func IsListening(path string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	conn, err := Dial(ctx, path)
	if err != nil {
		return false
	}
	_ = conn.Close()
	return true
}

// Listen listens on a unix socket only this user can connect to, with no moment where anyone
// else could: bound inside a fresh owner-only folder next to its path, made owner-only, then
// moved into place. A socket left by a crashed program is replaced; a live one is not.
func Listen(path string) (net.Listener, error) {
	if _, err := os.Stat(path); err == nil {
		if IsListening(path) {
			return nil, fmt.Errorf("something is already listening on %s", path)
		}
		_ = os.Remove(path)
	}
	dir, err := os.MkdirTemp(filepath.Dir(path), ".sh-") // created 0700
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	bound := filepath.Join(dir, "s")
	l, err := net.Listen("unix", bound)
	if err != nil {
		return nil, err
	}
	ul := l.(*net.UnixListener)
	// The listener would unlink the temporary name on close; the moved socket is removed below.
	ul.SetUnlinkOnClose(false)
	if err := os.Chmod(bound, 0o600); err != nil {
		_ = l.Close()
		return nil, err
	}
	if err := os.Rename(bound, path); err != nil {
		_ = l.Close()
		return nil, err
	}
	info, _ := os.Stat(path)
	return &movedSocket{Listener: l, path: path, info: info}, nil
}

type movedSocket struct {
	net.Listener
	path string
	info fs.FileInfo
}

// Close removes the socket unless another program has since replaced it.
func (m *movedSocket) Close() error {
	err := m.Listener.Close()
	if now, statErr := os.Stat(m.path); statErr == nil && m.info != nil && os.SameFile(now, m.info) {
		_ = os.Remove(m.path)
	}
	return err
}
