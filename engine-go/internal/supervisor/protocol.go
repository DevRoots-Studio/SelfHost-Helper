// Package supervisor is selfhost-supervisor (ADR-0013): it owns app processes so they outlive
// the engine, and speaks protocol v1 with it, newline-delimited JSON over a local pipe or socket.
// The same protocol as the TypeScript supervisor, so either engine can use either supervisor.
package supervisor

import (
	"encoding/json"
	"errors"
)

// ProtocolVersion is bumped on any breaking change.
const ProtocolVersion = 1

// Spec says how to run one process.
type Spec struct {
	ID            string            `json:"id"`
	Command       string            `json:"command"`
	Args          []string          `json:"args"`
	Cwd           string            `json:"cwd"`
	Env           map[string]string `json:"env"`
	RestartPolicy string            `json:"restartPolicy"`
	LogDir        string            `json:"logDir"`
	DeploymentID  string            `json:"deploymentId,omitempty"`
	Pty           bool              `json:"pty"`
}

func (s *Spec) validate() error {
	if s.ID == "" || s.Command == "" || s.Cwd == "" || s.LogDir == "" {
		return errors.New("spec needs id, command, cwd and logDir")
	}
	switch s.RestartPolicy {
	case "never", "on-failure", "always":
	default:
		return errors.New("unknown restart policy")
	}
	if s.Args == nil {
		s.Args = []string{}
	}
	if s.Env == nil {
		s.Env = map[string]string{}
	}
	return nil
}

// State is a process as the supervisor reports it. starting/running/stopping are live; exited
// is finished and not restarting (or stopped); crashed gave up after failures.
type State struct {
	ID        string `json:"id"`
	Pid       *int   `json:"pid"`
	State     string `json:"state"`
	Restarts  int    `json:"restarts"`
	StartedAt *int64 `json:"startedAt"`
	ExitCode  *int   `json:"exitCode"`
}

// Message is any protocol message, in either direction; Type says which fields apply.
type Message struct {
	Type              string  `json:"type"`
	ReqID             *string `json:"reqId,omitempty"`
	ProtocolVersion   *int    `json:"protocolVersion,omitempty"`
	SupervisorVersion string  `json:"supervisorVersion,omitempty"`
	Pid               *int    `json:"pid,omitempty"`
	Processes         []State `json:"processes,omitempty"`
	Spec              *Spec   `json:"spec,omitempty"`
	ID                string  `json:"id,omitempty"`
	GraceMs           *int    `json:"graceMs,omitempty"`
	Data              *string `json:"data,omitempty"`
	Code              string  `json:"code,omitempty"`
	Message           string  `json:"message,omitempty"`
	Process           *State  `json:"process,omitempty"`
}

func encode(m any) []byte {
	raw, _ := json.Marshal(m)
	return append(raw, '\n')
}

func ptr[T any](v T) *T { return &v }

// Replies are written as their own shapes so required fields are always present (an empty
// process list is `[]`, not missing).
type helloReply struct {
	Type              string  `json:"type"`
	ReqID             string  `json:"reqId"`
	ProtocolVersion   int     `json:"protocolVersion"`
	SupervisorVersion string  `json:"supervisorVersion"`
	Pid               int     `json:"pid"`
	Processes         []State `json:"processes"`
}

type listReply struct {
	Type      string  `json:"type"`
	ReqID     string  `json:"reqId"`
	Processes []State `json:"processes"`
}

type okReply struct {
	Type  string `json:"type"`
	ReqID string `json:"reqId"`
}

type errorReply struct {
	Type    string `json:"type"`
	ReqID   string `json:"reqId"`
	Code    string `json:"code"`
	Message string `json:"message"`
}

type stateEvent struct {
	Type    string `json:"type"`
	Process State  `json:"process"`
}
