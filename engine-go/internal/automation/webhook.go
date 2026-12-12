package automation

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"strings"
)

// Verdict is what a webhook delivery turned out to be: push (look at the remote now), ping (the
// provider testing it), ignored (signed, but not a push) or unauthorized.
type Verdict struct {
	Kind     string
	Provider string
	Event    string
}

func same(a, b string) bool {
	return len(a) == len(b) && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// VerifyWebhook checks a delivery against the service's secret and says what it is. Header names
// are lower case. GitHub (and anything sending its headers), Gitea and Forgejo (HMAC), GitLab (a
// secret token) and Bitbucket (HMAC).
func VerifyWebhook(headers map[string]string, body []byte, secret string) Verdict {
	header := func(name string) (string, bool) {
		v, ok := headers[name]
		return strings.TrimSpace(v), ok
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(body)
	expected := hex.EncodeToString(mac.Sum(nil))
	no := Verdict{Kind: "unauthorized"}

	if event, ok := header("x-gitlab-event"); ok {
		if token, _ := header("x-gitlab-token"); token == "" || !same(token, secret) {
			return no
		}
		if event == "Push Hook" {
			return Verdict{Kind: "push", Provider: "gitlab"}
		}
		return Verdict{Kind: "ignored", Provider: "gitlab", Event: event}
	}
	event, ok := header("x-gitea-event")
	if !ok {
		event, ok = header("x-forgejo-event")
	}
	if ok {
		signature, has := header("x-gitea-signature")
		if !has {
			signature, _ = header("x-forgejo-signature")
		}
		if !same(strings.ToLower(signature), expected) {
			return no
		}
		if event == "push" {
			return Verdict{Kind: "push", Provider: "gitea"}
		}
		return Verdict{Kind: "ignored", Provider: "gitea", Event: event}
	}
	if event, ok := header("x-event-key"); ok {
		signature, _ := header("x-hub-signature")
		if !same(strings.ToLower(signature), "sha256="+expected) {
			return no
		}
		switch event {
		case "repo:push":
			return Verdict{Kind: "push", Provider: "bitbucket"}
		case "diagnostics:ping":
			return Verdict{Kind: "ping", Provider: "bitbucket"}
		}
		return Verdict{Kind: "ignored", Provider: "bitbucket", Event: event}
	}
	signature, _ := header("x-hub-signature-256")
	if !same(strings.ToLower(signature), "sha256="+expected) {
		return no
	}
	event, ok = header("x-github-event")
	if !ok {
		event = "push"
	}
	switch event {
	case "ping":
		return Verdict{Kind: "ping", Provider: "github"}
	case "push":
		return Verdict{Kind: "push", Provider: "github"}
	}
	return Verdict{Kind: "ignored", Provider: "github", Event: event}
}

// While a webhook has delivered within this long, polling slows to a safety net (ADR-0034).
const (
	webhookActiveMs          = 7 * 24 * 3600_000
	webhookSafetyPollMinutes = 60
	jitter                   = 0.1
	maxBackoffMs             = 60 * 60_000
)

// PollMinutes is how often to poll: the interval, or at most hourly while the webhook works.
func PollMinutes(interval int, webhookLastAt *int64, now int64) int {
	if webhookLastAt != nil && now-*webhookLastAt < webhookActiveMs {
		return max(interval, webhookSafetyPollMinutes)
	}
	return interval
}

// NextCheckDelay is the wait before the next check (ms): the interval with ±10 % jitter, doubled
// per failure in a row up to an hour (or the interval when that's longer). random is in [0, 1).
func NextCheckDelay(intervalMinutes, failures int, random func() float64) int64 {
	base := float64(intervalMinutes) * 60_000
	wait := base
	if failures > 0 {
		cap := max(base, maxBackoffMs)
		wait = min(cap, base*float64(int64(1)<<min(failures, 20)))
	}
	return roundHalfUp(wait * (1 + (random()*2-1)*jitter))
}

func roundHalfUp(x float64) int64 {
	n := int64(x)
	if x-float64(n) >= 0.5 {
		n++
	}
	return n
}

// SplitUpstream reads "origin/main" as the remote and its branch (remote names have no "/").
func SplitUpstream(upstream string) (remote, branch string, ok bool) {
	i := strings.IndexByte(upstream, '/')
	if i <= 0 || i == len(upstream)-1 {
		return "", "", false
	}
	return upstream[:i], upstream[i+1:], true
}
