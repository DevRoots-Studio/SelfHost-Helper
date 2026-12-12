package docker

import (
	"encoding/json"
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// ParseState maps `docker inspect --format {{json .State}}` to a runtime status.
func ParseState(text string) string {
	var state struct {
		Status   string
		ExitCode int
		Health   *struct{ Status string }
	}
	if json.Unmarshal([]byte(text), &state) != nil {
		return "unknown"
	}
	switch state.Status {
	case "running":
		if state.Health != nil && state.Health.Status == "unhealthy" {
			return "degraded"
		}
		return "running"
	case "created", "restarting":
		return "starting"
	case "removing":
		return "stopping"
	case "paused":
		return "degraded"
	case "exited":
		if state.ExitCode == 0 {
			return "stopped"
		}
		return "crashed"
	case "dead":
		return "crashed"
	}
	return "unknown"
}

var units = map[string]float64{"b": 1, "kb": 1e3, "mb": 1e6, "gb": 1e9, "tb": 1e12,
	"kib": 1024, "mib": 1 << 20, "gib": 1 << 30, "tib": 1 << 40}

var sizeText = regexp.MustCompile(`(?i)^\s*([\d.]+)\s*([a-z]+)\s*$`)

// ParseSize reads `12.5MiB`, `1.2GB`, `512B` as bytes.
func ParseSize(text string) (int64, bool) {
	m := sizeText.FindStringSubmatch(text)
	if m == nil {
		return 0, false
	}
	unit, ok := units[strings.ToLower(m[2])]
	n, err := strconv.ParseFloat(m[1], 64)
	if !ok || err != nil {
		return 0, false
	}
	return int64(math.Round(n * unit)), true
}

// Sample is one container's resource use; nil fields are unknown, never zero (ADR-0030).
type Sample struct {
	CPUPercent   *float64
	MemoryBytes  *int64
	ProcessCount *int
}

// ParseStats reads one line of `docker stats --no-stream --format {{json .}}`. Docker gives
// strings ("CPUPerc":"1.41%", "MemUsage":"9.5MiB / 15GiB"); Podman's docker gives numbers.
func ParseStats(line string) Sample {
	var row map[string]any
	var out Sample
	if json.Unmarshal([]byte(strings.TrimSpace(strings.SplitN(line, "\n", 2)[0])), &row) != nil {
		return out
	}
	if n, ok := row["CPU"].(float64); ok {
		out.CPUPercent = &n
	} else if s, ok := row["CPUPerc"].(string); ok {
		if n, err := strconv.ParseFloat(strings.TrimSuffix(strings.TrimSpace(s), "%"), 64); err == nil {
			out.CPUPercent = &n
		}
	}
	if n, ok := row["MemUsage"].(float64); ok {
		b := int64(math.Round(n))
		out.MemoryBytes = &b
	} else if s, ok := row["MemUsage"].(string); ok {
		if b, ok := ParseSize(strings.SplitN(s, "/", 2)[0]); ok {
			out.MemoryBytes = &b
		}
	}
	if n, ok := row["PIDs"].(float64); ok {
		p := int(n)
		out.ProcessCount = &p
	} else if s, ok := row["PIDs"].(string); ok {
		if p, err := strconv.Atoi(strings.TrimSpace(s)); err == nil {
			out.ProcessCount = &p
		}
	}
	return out
}

// StatsContainerID is the container id of one stats line (Docker `ID`, Podman `ContainerID`).
func StatsContainerID(line string) string {
	var row struct{ ID, ContainerID string }
	if json.Unmarshal([]byte(line), &row) != nil {
		return ""
	}
	if row.ID != "" {
		return row.ID
	}
	return row.ContainerID
}

// LogChunk is one line of a container's output.
type LogChunk struct {
	At     time.Time
	Stream string
	Text   string
}

// ParseLogLine reads `2024-11-28T10:00:00.123456789Z text` (docker logs --timestamps).
func ParseLogLine(line, stream string, now time.Time) (LogChunk, bool) {
	stamp, text, found := strings.Cut(line, " ")
	at, err := time.Parse(time.RFC3339Nano, stamp)
	if err != nil {
		if line == "" {
			return LogChunk{}, false
		}
		return LogChunk{At: now, Stream: stream, Text: line}, true
	}
	if !found {
		text = ""
	}
	return LogChunk{At: at, Stream: stream, Text: text}, true
}

var exitedCode = regexp.MustCompile(`Exited \((-?\d+)\)`)

// ParsePsLine reads `<service id>\t<state>\t<status>` from `docker ps --format`, e.g.
// `svc\texited\tExited (1) 2 minutes ago`.
func ParsePsLine(line string) (serviceID, status string, ok bool) {
	parts := strings.Split(strings.TrimSpace(line), "\t")
	if len(parts) < 2 || parts[0] == "" || parts[1] == "" {
		return "", "", false
	}
	detail := ""
	if len(parts) > 2 {
		detail = parts[2]
	}
	code := 0
	if m := exitedCode.FindStringSubmatch(detail); m != nil {
		code, _ = strconv.Atoi(m[1])
	}
	state := map[string]any{"Status": parts[1], "ExitCode": code}
	if strings.Contains(detail, "(unhealthy)") {
		state["Health"] = map[string]string{"Status": "unhealthy"}
	}
	raw, _ := json.Marshal(state)
	return parts[0], ParseState(string(raw)), true
}
