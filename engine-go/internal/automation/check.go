package automation

import (
	"errors"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Watcher is a service following a remote branch, as one check sees it.
type Watcher struct {
	ServiceID string
	Mode      string   // deploy | notify
	Pending   *Pending // what it last found waiting, to skip a fetch when nothing changed
}

// Outcome is what one check found for one service: current, pending (notify), pulled (deploy
// the revision), blocked (couldn't bring the commits in) or unreachable (back off).
type Outcome struct {
	Kind         string
	RemoteCommit string
	Pending      *Pending
	Revision     *contract.CommitRef
	Error        string
}

// CheckTarget checks one remote branch for every service following it (ADR-0034): one
// `git ls-remote` however many services share the repository. New commits are fast-forwarded
// for services set to deploy; services set to notify learn how many are waiting.
func CheckTarget(r *Remote, t Target, watchers []Watcher) map[string]Outcome {
	all := func(o Outcome) map[string]Outcome {
		out := map[string]Outcome{}
		for _, w := range watchers {
			out[w.ServiceID] = o
		}
		return out
	}
	remoteCommit, err := r.RemoteHead(t)
	if err != nil {
		return all(Outcome{Kind: "unreachable", Error: message(err)})
	}
	if head := r.Head(t.Top); head == remoteCommit || (head != "" && r.Contains(t.Top, remoteCommit)) {
		return all(Outcome{Kind: "current", RemoteCommit: remoteCommit})
	}
	var pulled *contract.CommitRef
	blocked := ""
	for _, w := range watchers {
		if w.Mode == "deploy" {
			if rev, err := r.FastForward(t); err != nil {
				blocked = message(err)
			} else {
				pulled = &rev
			}
			break
		}
	}
	out := map[string]Outcome{}
	fetched := false
	var fetchErr error
	for _, w := range watchers {
		switch {
		case pulled != nil && w.Mode == "deploy":
			out[w.ServiceID] = Outcome{Kind: "pulled", RemoteCommit: remoteCommit, Revision: pulled}
		case pulled != nil:
			// Notify-mode services sharing the folder have it already.
			out[w.ServiceID] = Outcome{Kind: "current", RemoteCommit: remoteCommit}
		case w.Mode == "deploy":
			out[w.ServiceID] = Outcome{Kind: "blocked", RemoteCommit: remoteCommit, Error: blocked}
		case w.Pending != nil && w.Pending.Latest.Commit == remoteCommit:
			out[w.ServiceID] = Outcome{Kind: "pending", RemoteCommit: remoteCommit, Pending: w.Pending}
		default:
			if !fetched {
				fetched, fetchErr = true, r.Fetch(t)
			}
			if fetchErr != nil {
				out[w.ServiceID] = Outcome{Kind: "unreachable", Error: message(fetchErr)}
				continue
			}
			p, err := r.Pending(t.Top, remoteCommit)
			if err != nil {
				out[w.ServiceID] = Outcome{Kind: "unreachable", Error: message(err)}
				continue
			}
			out[w.ServiceID] = Outcome{Kind: "pending", RemoteCommit: remoteCommit, Pending: p}
		}
	}
	return out
}

func message(err error) string {
	var p *Problem
	if errors.As(err, &p) {
		return p.Message
	}
	return err.Error()
}
