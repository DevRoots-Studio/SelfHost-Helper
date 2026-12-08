package supervisor

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"os/exec"
	"strconv"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/platform"
)

const requestTimeout = 60 * time.Second

// Error is a failure the supervisor (or the connection to it) reported.
type Error struct{ Code, Message string }

func (e *Error) Error() string { return e.Message }

// Client is one connection to the supervisor: request/reply plus pushed state events.
type Client struct {
	conn      net.Conn
	mu        sync.Mutex
	pending   map[string]chan Message
	next      int
	closed    chan struct{}
	onState   func(State)
	Version   string
	Pid       int
	Processes []State
}

// Connect connects and does the handshake.
func Connect(pipePath string, onState func(State)) (*Client, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	nc, err := platform.Dial(ctx, pipePath)
	if err != nil {
		return nil, err
	}
	if onState == nil {
		onState = func(State) {}
	}
	c := &Client{conn: nc, pending: map[string]chan Message{}, closed: make(chan struct{}), onState: onState}
	go c.read()
	reply, err := c.request(Message{Type: "hello", ProtocolVersion: ptr(ProtocolVersion)})
	if err != nil {
		c.Close()
		return nil, err
	}
	if reply.Type != "hello" {
		c.Close()
		return nil, &Error{"PROTOCOL", "Unexpected handshake reply"}
	}
	c.Version = reply.SupervisorVersion
	if reply.Pid != nil {
		c.Pid = *reply.Pid
	}
	c.Processes = reply.Processes
	return c, nil
}

func (c *Client) read() {
	scanner := bufio.NewScanner(c.conn)
	scanner.Buffer(make([]byte, 64*1024), 16*1024*1024)
	for scanner.Scan() {
		var m Message
		if json.Unmarshal(scanner.Bytes(), &m) != nil {
			continue
		}
		if m.Type == "state" && m.Process != nil {
			c.onState(*m.Process)
			continue
		}
		if m.ReqID == nil {
			continue
		}
		c.mu.Lock()
		ch := c.pending[*m.ReqID]
		delete(c.pending, *m.ReqID)
		c.mu.Unlock()
		if ch != nil {
			ch <- m
		}
	}
	c.mu.Lock()
	select {
	case <-c.closed:
	default:
		close(c.closed)
	}
	c.mu.Unlock()
	_ = c.conn.Close()
}

// IsClosed reports whether the connection went away.
func (c *Client) IsClosed() bool {
	select {
	case <-c.closed:
		return true
	default:
		return false
	}
}

func (c *Client) Close() { _ = c.conn.Close() }

func (c *Client) request(m Message) (Message, error) {
	if c.IsClosed() {
		return Message{}, &Error{"DISCONNECTED", "Not connected to the supervisor"}
	}
	c.mu.Lock()
	c.next++
	id := strconv.Itoa(c.next)
	ch := make(chan Message, 1)
	c.pending[id] = ch
	c.mu.Unlock()
	m.ReqID = &id
	if _, err := c.conn.Write(encode(m)); err != nil {
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
		return Message{}, &Error{"DISCONNECTED", "The supervisor connection closed"}
	}
	select {
	case reply := <-ch:
		if reply.Type == "error" {
			return reply, &Error{reply.Code, reply.Message}
		}
		return reply, nil
	case <-c.closed:
		return Message{}, &Error{"DISCONNECTED", "The supervisor connection closed"}
	case <-time.After(requestTimeout):
		c.mu.Lock()
		delete(c.pending, id)
		c.mu.Unlock()
		return Message{}, &Error{"TIMEOUT", fmt.Sprintf("The supervisor didn't answer %q", m.Type)}
	}
}

func (c *Client) Start(spec Spec) error {
	_, err := c.request(Message{Type: "start", Spec: &spec})
	return err
}

func (c *Client) Stop(id string, grace time.Duration) error {
	_, err := c.request(Message{Type: "stop", ID: id, GraceMs: ptr(int(grace / time.Millisecond))})
	return err
}

func (c *Client) List() ([]State, error) {
	reply, err := c.request(Message{Type: "list"})
	if err != nil {
		return nil, err
	}
	return reply.Processes, nil
}

// Launch says how to start the supervisor when it isn't running.
type Launch struct {
	PipePath string
	Command  string
	Args     []string
}

// ConnectOrStart connects, starting the supervisor first if needed, detached so it outlives
// the engine (ADR-0013).
func ConnectOrStart(l Launch, onState func(State)) (*Client, error) {
	if c, err := Connect(l.PipePath, onState); err == nil {
		return c, nil
	}
	start := func(detach func(*exec.Cmd)) error {
		cmd := exec.Command(l.Command, l.Args...)
		cmd.Env = append(os.Environ(), "SELFHOST_SUPERVISOR_PIPE="+l.PipePath)
		detach(cmd)
		if err := cmd.Start(); err != nil {
			return err
		}
		return cmd.Process.Release()
	}
	if err := start(DetachAttr); err != nil {
		// Windows: the engine's job may forbid breaking away.
		if err2 := start(DetachAttrInJob); err2 != nil {
			return nil, &Error{"UNAVAILABLE", "The supervisor didn't start: " + err2.Error()}
		}
	}
	deadline := time.Now().Add(10 * time.Second)
	var last error = errors.New("timed out")
	for time.Now().Before(deadline) {
		time.Sleep(100 * time.Millisecond)
		c, err := Connect(l.PipePath, onState)
		if err == nil {
			return c, nil
		}
		last = err
	}
	return nil, &Error{"UNAVAILABLE", "The supervisor didn't start: " + last.Error()}
}

// Link is the engine's connection to the supervisor: connects lazily (starting it if needed)
// and reconnects after it went away.
type Link struct {
	launch  Launch
	mu      sync.Mutex
	client  *Client
	onState func(State)
}

func NewLink(l Launch, onState func(State)) *Link { return &Link{launch: l, onState: onState} }

func (k *Link) Get() (*Client, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.client != nil && !k.client.IsClosed() {
		return k.client, nil
	}
	c, err := ConnectOrStart(k.launch, k.onState)
	if err != nil {
		return nil, err
	}
	k.client = c
	return c, nil
}

// Existing returns the connection only when the supervisor is already running (never starts it).
func (k *Link) Existing() (*Client, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.client != nil && !k.client.IsClosed() {
		return k.client, nil
	}
	c, err := Connect(k.launch.PipePath, k.onState)
	if err != nil {
		return nil, err
	}
	k.client = c
	return c, nil
}

// Close disconnects; the supervisor and its apps keep running.
func (k *Link) Close() {
	k.mu.Lock()
	defer k.mu.Unlock()
	if k.client != nil {
		k.client.Close()
		k.client = nil
	}
}
