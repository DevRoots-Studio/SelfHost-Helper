package domains

import (
	"regexp"
	"strings"
	"time"
)

func nowISO() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

// LogEntry is one line of Caddy's JSON log.
type LogEntry struct {
	Level      string `json:"level"`
	Logger     string `json:"logger"`
	Msg        string `json:"msg"`
	Error      string `json:"error"`
	Identifier string `json:"identifier"`
}

var (
	certificateOK = regexp.MustCompile(`(?i)certificate obtained successfully|certificate is valid|skipping certificate`)
	noDNS         = regexp.MustCompile(`(?i)NXDOMAIN|no such host|DNS problem`)
	unreachable   = regexp.MustCompile(`(?i)connection refused|timeout|Timeout during connect|unauthorized`)
)

// Status is a domain's state from Caddy's state and log: certificate obtained, or the last error.
func Status(hostname, state string, caddyError *string, log []LogEntry) (string, *string) {
	if state == "failed" {
		return "error", caddyError
	}
	if state != "running" {
		return "waiting", ptr("Starting Caddy…")
	}
	for i := len(log) - 1; i >= 0; i-- {
		e := log[i]
		if e.Identifier != hostname && !strings.Contains(e.Msg, hostname) && !strings.Contains(e.Error, hostname) {
			continue
		}
		if certificateOK.MatchString(e.Msg) {
			return "secure", nil
		}
		if e.Level == "error" {
			msg := e.Error
			if msg == "" {
				msg = e.Msg
			}
			return "error", ptr(plain(msg))
		}
	}
	return "waiting", ptr("Getting a certificate…")
}

func ptr[T any](v T) *T { return &v }

// plain says the usual certificate problems plainly.
func plain(err string) string {
	switch {
	case noDNS.MatchString(err):
		return "The domain doesn't point anywhere yet. Add an A (or AAAA) record for it with this computer's public address."
	case unreachable.MatchString(err):
		return "The certificate authority couldn't reach this computer. Check the domain points here and that ports 80 and 443 reach it (router port forwarding)."
	}
	return err
}
