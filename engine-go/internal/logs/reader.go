package logs

import (
	"bytes"
	"encoding/json"
	"regexp"
	"strconv"
)

// Page is some log lines and the cursor to read on from.
type Page struct {
	Lines  []Line `json:"lines"`
	Cursor string `json:"cursor"`
}

var cursorPattern = regexp.MustCompile(`^(\d{8}-\d+\.ndjson):(\d+)$`)

func parse(data []byte) []Line {
	var out []Line
	for _, raw := range bytes.Split(data, []byte("\n")) {
		if len(raw) == 0 {
			continue
		}
		var l Line
		// A torn line (crash mid-write) is skipped rather than failing the whole read.
		if json.Unmarshal(raw, &l) == nil {
			out = append(out, l)
		}
	}
	return out
}

func encodeCursor(segment string, offset int) string { return segment + ":" + strconv.Itoa(offset) }

// Tail returns the last `limit` lines and a cursor at the end.
func Tail(dir string, limit int) Page {
	files := ListSegments(dir)
	if len(files) == 0 {
		return Page{Lines: []Line{}, Cursor: ""}
	}
	var lines []Line
	size := 0
	for i := len(files) - 1; i >= 0 && (len(lines) < limit || i == len(files)-1); i-- {
		data := ReadSegment(dir, files[i])
		if i == len(files)-1 {
			size = len(data)
		}
		lines = append(parse(data), lines...)
	}
	if len(lines) > limit {
		lines = lines[len(lines)-limit:]
	}
	if lines == nil {
		lines = []Line{}
	}
	return Page{Lines: lines, Cursor: encodeCursor(files[len(files)-1], size)}
}

// After returns complete lines written after `cursor` (from Tail or an earlier call), at most
// `limit`. An unknown or empty cursor starts at the beginning.
func After(dir, cursor string, limit int) Page { return AfterSince(dir, cursor, limit, -1) }

// AfterSince is After, keeping only lines from `since` (ms) on when it's 0 or more. Without a
// cursor it starts at the first segment of since's day (a segment is named for the day of its
// first line and ends with that day).
func AfterSince(dir, cursor string, limit int, since int64) Page {
	files := ListSegments(dir)
	index, offset := 0, 0
	m := cursorPattern.FindStringSubmatch(cursor)
	if m == nil && since >= 0 {
		day := dayOf(since)
		index = -1
		for i, f := range files {
			if len(f) >= 8 && f[:8] >= day {
				index = i
				break
			}
		}
	}
	if m != nil {
		index = -1
		for i, f := range files {
			if f == m[1] {
				index = i
				offset, _ = strconv.Atoi(m[2])
				break
			}
		}
		if index == -1 {
			for i, f := range files {
				if f > m[1] {
					index = i
					break
				}
			}
		}
	}
	if index == -1 || index >= len(files) {
		return Page{Lines: []Line{}, Cursor: cursor}
	}
	lines := []Line{}
	position := encodeCursor(files[index], offset)
	for ; index < len(files) && len(lines) < limit; index, offset = index+1, 0 {
		data := ReadSegment(dir, files[index])
		end := bytes.LastIndexByte(data, '\n') + 1 // only complete lines
		consumed := offset
		if end > offset {
			for _, raw := range bytes.Split(data[offset:end-1], []byte("\n")) {
				if len(lines) >= limit {
					break
				}
				consumed += len(raw) + 1
				var l Line
				if len(raw) > 0 && json.Unmarshal(raw, &l) == nil && (since < 0 || l.Ts >= since) {
					lines = append(lines, l)
				}
			}
		}
		position = encodeCursor(files[index], max(consumed, offset))
	}
	return Page{Lines: lines, Cursor: position}
}
