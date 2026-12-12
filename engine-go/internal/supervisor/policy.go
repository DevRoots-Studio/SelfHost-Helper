package supervisor

import "time"

// StableAfter: a process that ran this long counts as healthy, and its failure streak resets.
const StableAfter = 30 * time.Second

// Crash loop: this many failures inside the window stops the restarts (08-execution).
const (
	crashLoopFailures = 5
	crashLoopWindow   = 60 * time.Second
)

// Backoff after the Nth consecutive failure: 1s, 2s, 4s … capped at 30s.
func Backoff(consecutiveFailures int) time.Duration {
	n := max(0, consecutiveFailures-1)
	if n > 5 {
		return 30 * time.Second
	}
	return min(30*time.Second, time.Second<<n)
}

// decision is what to do when a process exits: restart after Delay, or settle in State.
type decision struct {
	Restart bool
	Delay   time.Duration
	State   string
}

// decide is pure, so the rules are testable without spawning anything. failureTimes includes
// this exit if it failed. exitCode nil means it never ran or was killed by a signal.
func decide(policy string, exitCode *int, stopRequested bool, failureTimes []time.Time, consecutiveFailures int, now time.Time) decision {
	failed := exitCode == nil || *exitCode != 0
	if stopRequested {
		return decision{State: "exited"}
	}
	if policy == "never" || (policy == "on-failure" && !failed) {
		if failed {
			return decision{State: "crashed"}
		}
		return decision{State: "exited"}
	}
	if failed {
		recent := 0
		for _, t := range failureTimes {
			if now.Sub(t) < crashLoopWindow {
				recent++
			}
		}
		if recent >= crashLoopFailures {
			return decision{State: "crashed"}
		}
		return decision{Restart: true, Delay: Backoff(consecutiveFailures)}
	}
	return decision{Restart: true, Delay: time.Second}
}
