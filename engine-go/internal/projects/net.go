// Package projects is projects and their services (02-domain-model): create from a detected
// folder, deploy through the state machine, stop, and report status.
package projects

import (
	"context"
	"errors"
	"net"
	"strconv"
	"time"
)

// PortRange is where host ports for apps come from, away from common dev ports.
type PortRange struct{ First, Last int }

var DefaultPorts = PortRange{41000, 41999}

func addr(port int) string { return net.JoinHostPort("127.0.0.1", strconv.Itoa(port)) }

// CanConnect reports whether something accepts TCP connections on the port. It hangs up
// politely (half-close, then a short read) rather than resetting: apps that greet each
// connection crash on a reset. A socket connected to itself is no answer.
func CanConnect(port int, timeout time.Duration) bool {
	conn, err := net.DialTimeout("tcp", addr(port), timeout)
	if err != nil {
		return false
	}
	tcp := conn.(*net.TCPConn)
	if tcp.LocalAddr().String() == tcp.RemoteAddr().String() {
		_ = conn.Close()
		return false
	}
	go func() {
		_ = tcp.CloseWrite()
		_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
		buf := make([]byte, 4096)
		for {
			if _, err := conn.Read(buf); err != nil {
				break
			}
		}
		_ = conn.Close()
	}()
	return true
}

func canBind(port int) bool {
	l, err := net.Listen("tcp", addr(port))
	if err != nil {
		return false
	}
	_ = l.Close()
	return true
}

// IsPortFree: nothing listens on the port. Binding alone isn't enough: macOS and Windows let us
// bind 127.0.0.1 next to a program listening on every address, which would answer for the app.
func IsPortFree(port int) bool { return canBind(port) && !CanConnect(port, 500*time.Millisecond) }

// AllocatePort picks the first port in range that no service owns and nothing is bound to.
func AllocatePort(taken map[int]bool, r PortRange) (int, error) {
	for p := r.First; p <= r.Last; p++ {
		if !taken[p] && IsPortFree(p) {
			return p, nil
		}
	}
	return 0, errors.New("no free port left for apps on this computer")
}

// Outcome of waiting for a freshly started app.
const (
	Ready     = "ready"
	Exited    = "exited"
	TimedOut  = "timeout"
	Cancelled = "cancelled"
)

// WaitUntilReady waits for an app (starting → running): with a port it must accept
// connections; without one it must still be alive after a short settle time.
func WaitUntilReady(ctx context.Context, port int, isAlive func() bool, timeout, settle time.Duration) string {
	return waitReady(ctx, port, CanConnect, isAlive, timeout, settle)
}

// Answers reports whether something really serves the port: Docker's port proxy accepts a
// connection before the app in the container listens, then closes it at once. A connection
// that stays open (the app waits for the client) or that says something first counts.
func Answers(port int, wait time.Duration) bool {
	conn, err := net.DialTimeout("tcp", addr(port), wait)
	if err != nil {
		return false
	}
	defer conn.Close()
	if conn.LocalAddr().String() == conn.RemoteAddr().String() {
		return false // connected to itself: nothing listens
	}
	_ = conn.SetReadDeadline(time.Now().Add(300 * time.Millisecond))
	n, err := conn.Read(make([]byte, 1))
	var ne net.Error
	return n > 0 || (errors.As(err, &ne) && ne.Timeout())
}

// WaitUntilAnswering is WaitUntilReady for apps behind Docker's port proxy.
func WaitUntilAnswering(ctx context.Context, port int, isAlive func() bool, timeout, settle time.Duration) string {
	return waitReady(ctx, port, Answers, isAlive, timeout, settle)
}

func waitReady(ctx context.Context, port int, probe func(int, time.Duration) bool, isAlive func() bool, timeout, settle time.Duration) string {
	wait := timeout
	if port == 0 {
		wait = settle
	}
	deadline := time.Now().Add(wait)
	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			return Cancelled
		}
		if port != 0 && probe(port, time.Second) {
			return Ready
		}
		if !isAlive() {
			return Exited
		}
		select {
		case <-ctx.Done():
			return Cancelled
		case <-time.After(250 * time.Millisecond):
		}
	}
	if port == 0 {
		if isAlive() {
			return Ready
		}
		return Exited
	}
	return TimedOut
}
