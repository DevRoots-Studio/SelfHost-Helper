// Package onboarding is the first-run guide (15-onboarding-ux): each person launches one of the
// example apps, then goes on alone. Progress is kept per person in the workspace settings, so it
// follows them from device to device.
package onboarding

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/detect"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/gitcli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
)

// ExamplesRepo is where the guide gets its example apps (contracts EXAMPLES_REPO).
const ExamplesRepo = "https://github.com/DevRoots-Studio/selfhost-examples.git"

// Examples are contracts' ONBOARDING_EXAMPLES: id and title.
var Examples = map[string]string{
	"static/plain-html": "A web page",
	"node/web-server":   "A Node.js website",
	"node/express-api":  "An API with Express",
	"python/flask-web":  "A Python website",
	"go/web-server":     "A Go web server",
	"php/plain-page":    "A PHP page",
}

// State is where a person is in the guide.
type State struct {
	Done      bool    `json:"done"`
	ProjectID *string `json:"projectId"`
}

type stored struct {
	Done      *bool   `json:"done,omitempty"`
	ProjectID *string `json:"projectId,omitempty"`
}

// Error is a failure fit for the caller.
type Error = projects.Error

// Service is the onboarding API.
type Service struct {
	DB       *db.DB
	Projects *projects.Service
	Git      *gitcli.Git
	Home     string // the engine computer's home folder; examples go in "SelfHost Apps" there
	Repo     string // where to clone the examples from (tests use a local repository)
}

func readAll(ctx context.Context, q db.Querier) (string, map[string]json.RawMessage, map[string]json.RawMessage, error) {
	id, settings, err := db.WorkspaceSettings(ctx, q)
	if err != nil {
		return "", nil, nil, err
	}
	if id == "" {
		return "", nil, nil, &Error{Code: "PRECONDITION_FAILED", Message: "This engine has no workspace yet."}
	}
	people := map[string]json.RawMessage{}
	if raw, ok := settings["onboarding"]; ok {
		_ = json.Unmarshal(raw, &people)
	}
	return id, settings, people, nil
}

func toState(raw json.RawMessage) State {
	var s stored
	_ = json.Unmarshal(raw, &s)
	out := State{ProjectID: s.ProjectID}
	if s.Done != nil {
		out.Done = *s.Done
	}
	return out
}

// Get is where this person is in the guide.
func (s *Service) Get(ctx context.Context, userID string) (State, error) {
	_, _, people, err := readAll(ctx, s.DB)
	if err != nil {
		return State{}, err
	}
	return toState(people[userID]), nil
}

func (s *Service) save(ctx context.Context, userID string, patch func(map[string]json.RawMessage)) (State, error) {
	var next State
	err := s.DB.Tx(ctx, func(tx *sql.Tx) error {
		id, settings, people, err := readAll(ctx, tx)
		if err != nil {
			return err
		}
		// Keep fields this engine doesn't know.
		mine := map[string]json.RawMessage{}
		_ = json.Unmarshal(people[userID], &mine)
		patch(mine)
		raw, _ := json.Marshal(mine)
		people[userID] = raw
		next = toState(raw)
		settings["onboarding"], _ = json.Marshal(people)
		return db.SetWorkspaceSettings(ctx, tx, id, settings)
	})
	return next, err
}

// Start gets the examples (cloned into "SelfHost Apps", or brought up to date) and launches one.
func (s *Service) Start(ctx context.Context, c projects.Caller, example string) (State, error) {
	title, ok := Examples[example]
	if !ok {
		return State{}, &Error{Code: "BAD_REQUEST", Message: "That example isn't in the list."}
	}
	if !s.Git.Available() {
		return State{}, &Error{Code: "PRECONDITION_FAILED",
			Message: "Getting the examples needs Git on the engine's computer. Install it, then try again."}
	}
	root := filepath.Join(s.Home, "SelfHost Apps")
	repo := filepath.Join(root, "selfhost-examples")
	if err := os.MkdirAll(root, 0o755); err != nil {
		return State{}, err
	}
	if _, err := os.Stat(filepath.Join(repo, ".git")); err == nil {
		// Already here from an earlier try: bring it up to date when that's simple, else use it as is.
		_, _ = s.Git.Run(ctx, repo, []string{"pull", "--ff-only", "-q"}, gitcli.Options{Timeout: 2 * time.Minute, AllowFailure: true})
	} else {
		if entries, err := os.ReadDir(repo); err == nil && len(entries) > 0 {
			return State{}, &Error{Code: "CONFLICT", Message: repo + " already has other files in it. Move them, then try again."}
		}
		source := s.Repo
		if source == "" {
			source = ExamplesRepo
		}
		if _, err := s.Git.Run(ctx, root, []string{"clone", "-q", "--depth", "1", "--", source, repo}, gitcli.Options{Timeout: 10 * time.Minute}); err != nil {
			return State{}, &Error{Code: "PRECONDITION_FAILED",
				Message: "Couldn't get the examples from GitHub. Check the internet connection, then try again. (" + err.Error() + ")"}
		}
	}
	folder := filepath.Join(append([]string{repo}, strings.Split(example, "/")...)...)
	detected, err := detect.Folder(folder)
	if err != nil || detected.Plan == nil {
		return State{}, &Error{Code: "PRECONDITION_FAILED", Message: "That example couldn't be set up. Try another one."}
	}
	deploy := true
	project, err := s.Projects.Create(ctx, c, projects.CreateInput{Name: title, Path: folder, Plan: detected.Plan, Deploy: &deploy})
	if err != nil {
		return State{}, err
	}
	return s.save(ctx, c.UserID, func(m map[string]json.RawMessage) {
		m["projectId"], _ = json.Marshal(project.ID)
	})
}

// Complete finishes the guide for this person.
func (s *Service) Complete(ctx context.Context, userID string) (State, error) {
	return s.save(ctx, userID, func(m map[string]json.RawMessage) { m["done"] = json.RawMessage("true") })
}
