package supervisor

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/platform"
)

// Server is the supervisor's protocol endpoint. Requests get a reply with the same reqId;
// process state changes are pushed to every connected engine as `state` events.
type Server struct {
	Processes *Manager
	version   string
	listener  net.Listener
	mu        sync.Mutex
	conns     map[*conn]bool
}

type conn struct {
	c    net.Conn
	out  chan []byte
	done chan struct{}
}

func (c *conn) send(m any) {
	select {
	case <-c.done:
	case c.out <- encode(m):
	default:
		// An engine that stopped reading is dropped rather than stalling every app.
		_ = c.c.Close()
	}
}

// Listen starts serving on pipePath.
func Listen(pipePath, version string) (*Server, error) {
	s := &Server{version: version, conns: map[*conn]bool{}}
	s.Processes = NewManager(func(state State) {
		s.mu.Lock()
		defer s.mu.Unlock()
		for c := range s.conns {
			c.send(stateEvent{Type: "state", Process: state})
		}
	})
	l, err := platform.Listen(pipePath)
	if err != nil {
		return nil, err
	}
	s.listener = l
	go s.accept()
	return s, nil
}

func (s *Server) accept() {
	for {
		nc, err := s.listener.Accept()
		if err != nil {
			return
		}
		c := &conn{c: nc, out: make(chan []byte, 1024), done: make(chan struct{})}
		s.mu.Lock()
		s.conns[c] = true
		s.mu.Unlock()
		go func() {
			for {
				select {
				case <-c.done:
					return
				case data := <-c.out:
					if _, err := nc.Write(data); err != nil {
						_ = nc.Close()
					}
				}
			}
		}()
		go s.serve(c)
	}
}

func (s *Server) serve(c *conn) {
	defer func() {
		s.mu.Lock()
		delete(s.conns, c)
		s.mu.Unlock()
		_ = c.c.Close()
		close(c.done)
	}()
	scanner := bufio.NewScanner(c.c)
	scanner.Buffer(make([]byte, 64*1024), 16*1024*1024)
	for scanner.Scan() {
		var m Message
		if err := json.Unmarshal(scanner.Bytes(), &m); err != nil || m.Type == "" {
			c.send(errorReply{"error", "", "BAD_MESSAGE", "Malformed message"})
			continue
		}
		if m.Type != "stdin" && m.ReqID == nil {
			c.send(errorReply{"error", "", "BAD_MESSAGE", "Malformed message"})
			continue
		}
		go s.handle(c, m)
	}
}

func (s *Server) handle(c *conn, m Message) {
	reply := func(err error) {
		if err == nil {
			c.send(okReply{"ok", *m.ReqID})
			return
		}
		code := "INTERNAL"
		if pe, ok := err.(*ProcessError); ok {
			code = pe.Code
		}
		c.send(errorReply{"error", *m.ReqID, code, err.Error()})
	}
	switch m.Type {
	case "hello":
		if m.ProtocolVersion == nil || *m.ProtocolVersion != ProtocolVersion {
			got := "none"
			if m.ProtocolVersion != nil {
				got = fmt.Sprint(*m.ProtocolVersion)
			}
			c.send(errorReply{"error", *m.ReqID, "PROTOCOL_MISMATCH",
				fmt.Sprintf("Supervisor speaks protocol %d, daemon sent %s", ProtocolVersion, got)})
			return
		}
		c.send(helloReply{"hello", *m.ReqID, ProtocolVersion, s.version, os.Getpid(), s.Processes.List()})
	case "list":
		c.send(listReply{"list", *m.ReqID, s.Processes.List()})
	case "start":
		if m.Spec == nil {
			reply(&ProcessError{"BAD_MESSAGE", "Malformed message"})
			return
		}
		reply(s.Processes.Start(*m.Spec))
	case "stop":
		if m.GraceMs == nil || *m.GraceMs < 0 {
			reply(&ProcessError{"BAD_MESSAGE", "Malformed message"})
			return
		}
		reply(s.Processes.Stop(m.ID, time.Duration(*m.GraceMs)*time.Millisecond))
	case "stdin":
		if m.Data != nil {
			s.Processes.Write(m.ID, *m.Data)
		}
	default:
		c.send(errorReply{"error", "", "BAD_MESSAGE", "Malformed message"})
	}
}

// Close stops listening; apps keep running unless stopApps.
func (s *Server) Close(stopApps bool, grace time.Duration) {
	if stopApps {
		s.Processes.Shutdown(grace)
	}
	_ = s.listener.Close()
	s.mu.Lock()
	for c := range s.conns {
		_ = c.c.Close()
	}
	s.mu.Unlock()
}
