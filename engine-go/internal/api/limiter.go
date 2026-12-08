package api

import (
	"container/list"
	"sync"
	"time"
)

// attemptLimiter counts failed attempts per caller address in a sliding window: setup and
// invite codes are 60-bit and single-use, so guessing one is hopeless, but this keeps an exposed
// port from being hammered anyway. Only failures count.
type attemptLimiter struct {
	maxFailures  int
	window       time.Duration
	maxAddresses int

	mu       sync.Mutex
	failures map[string]*list.Element // value: *failed
	order    *list.List               // least recently failed first
}

type failed struct {
	address string
	times   []time.Time
}

func newAttemptLimiter(maxFailures int, window time.Duration) *attemptLimiter {
	return &attemptLimiter{maxFailures: maxFailures, window: window, maxAddresses: 10_000,
		failures: map[string]*list.Element{}, order: list.New()}
}

func (l *attemptLimiter) recent(address string, now time.Time) []time.Time {
	el, ok := l.failures[address]
	if !ok {
		return nil
	}
	f := el.Value.(*failed)
	kept := f.times[:0]
	for _, t := range f.times {
		if t.After(now.Add(-l.window)) {
			kept = append(kept, t)
		}
	}
	f.times = kept
	if len(kept) == 0 {
		l.order.Remove(el)
		delete(l.failures, address)
	}
	return kept
}

// retryAfter is the seconds until address may try again, or 0 when it may now.
func (l *attemptLimiter) retryAfter(address string) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	recent := l.recent(address, now)
	if len(recent) < l.maxFailures {
		return 0
	}
	oldest := recent[len(recent)-l.maxFailures]
	wait := int(oldest.Add(l.window).Sub(now).Seconds() + 0.999)
	return max(1, wait)
}

func (l *attemptLimiter) fail(address string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	times := append(l.recent(address, now), now)
	if len(times) > l.maxFailures {
		times = times[len(times)-l.maxFailures:]
	}
	if el, ok := l.failures[address]; ok {
		l.order.Remove(el)
	}
	l.failures[address] = l.order.PushBack(&failed{address, times})
	for len(l.failures) > l.maxAddresses {
		front := l.order.Front()
		l.order.Remove(front)
		delete(l.failures, front.Value.(*failed).address)
	}
}
