// Package events is the engine's in-process event bus (ADR-0023): domain events for its own
// parts and for clients. Emitting never waits for subscribers.
package events

import (
	"encoding/json"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Event is one domain event: its type, workspace and time, plus the type's own fields.
type Event struct {
	Type        string
	WorkspaceID string
	At          int64
	Data        map[string]any
}

// MarshalJSON flattens the event as the TypeScript engine sends it.
func (e Event) MarshalJSON() ([]byte, error) {
	out := map[string]any{}
	for k, v := range e.Data {
		out[k] = v
	}
	out["type"] = e.Type
	out["workspaceId"] = e.WorkspaceID
	out["at"] = e.At
	return json.Marshal(out)
}

// Permission a member needs to receive each event type (contracts EVENT_PERMISSIONS).
var Permission = map[string]uint64{
	"project.changed":          contract.ProjectView,
	"category.changed":         contract.ProjectView,
	"service.status_changed":   contract.ProjectView,
	"deployment.state_changed": contract.ProjectView,
	"job.updated":              contract.ProjectView,
	"team.changed":             contract.ViewWorkspace,
	"tunnel.changed":           contract.ProjectView,
	"automation.changed":       contract.ProjectView,
}

// Bus delivers events to every subscriber.
type Bus struct {
	mu   sync.Mutex
	subs map[int]func(Event)
	next int
}

func NewBus() *Bus { return &Bus{subs: map[int]func(Event){}} }

// Emit publishes an event; subscribers run on their own goroutines' terms (they must not block).
func (b *Bus) Emit(kind, workspaceID string, data map[string]any) {
	if b == nil {
		return
	}
	e := Event{Type: kind, WorkspaceID: workspaceID, At: time.Now().UnixMilli(), Data: data}
	b.mu.Lock()
	subs := make([]func(Event), 0, len(b.subs))
	for _, s := range b.subs {
		subs = append(subs, s)
	}
	b.mu.Unlock()
	for _, s := range subs {
		func() {
			defer func() { _ = recover() }() // a failing subscriber never affects the others
			s(e)
		}()
	}
}

// Subscribe adds a subscriber; the returned function removes it.
func (b *Bus) Subscribe(fn func(Event)) func() {
	b.mu.Lock()
	defer b.mu.Unlock()
	id := b.next
	b.next++
	b.subs[id] = fn
	return func() {
		b.mu.Lock()
		delete(b.subs, id)
		b.mu.Unlock()
	}
}

// Viewer is who watches a stream.
type Viewer struct {
	WorkspaceID string
	IsOwner     bool
	Permissions uint64
}

// VisibleTo reports whether the viewer may see the event (05-api-and-transport).
func VisibleTo(v Viewer, e Event) bool {
	if e.WorkspaceID != v.WorkspaceID {
		return false
	}
	if v.IsOwner {
		return true
	}
	need := Permission[e.Type]
	return v.Permissions&need == need
}
