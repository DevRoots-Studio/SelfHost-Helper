// Package logs writes and reads an app's log segments (12-observability, ADR-0028): NDJSON
// files `<yyyymmdd>-<seq>.ndjson` in the service's log folder, compressed to `.zst` once rotated.
// The format is the TypeScript engine's, so logs survive switching engines.
package logs

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"github.com/klauspost/compress/zstd"
)

// SegmentMaxBytes rotates a segment once it reaches this size.
const SegmentMaxBytes = 8 * 1024 * 1024

// MaxLineChars splits longer lines (UTF-16 units, as JavaScript counts them).
const MaxLineChars = 16 * 1024

// Compressed is the suffix of a rotated segment.
const Compressed = ".zst"

var segmentFile = regexp.MustCompile(`^(\d{8})-(\d+)\.ndjson(\.zst)?$`)

// Line is one record.
type Line struct {
	Ts           int64  `json:"ts"`
	Stream       string `json:"stream"`
	Text         string `json:"text"`
	DeploymentID string `json:"deploymentId,omitempty"`
}

var (
	encoder, _ = zstd.NewWriter(nil)
	decoder, _ = zstd.NewReader(nil, zstd.WithDecoderConcurrency(0))
)

func dayOf(ms int64) string { return time.UnixMilli(ms).UTC().Format("20060102") }

// ListSegments names the segments as if uncompressed, oldest first; cursors refer to these names
// so they stay valid after compression.
func ListSegments(dir string) []string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	seen := map[string]bool{}
	for _, e := range entries {
		if segmentFile.MatchString(e.Name()) {
			seen[strings.TrimSuffix(e.Name(), Compressed)] = true
		}
	}
	names := make([]string, 0, len(seen))
	for n := range seen {
		names = append(names, n)
	}
	sort.Strings(names)
	return names
}

// ReadSegment returns a segment's uncompressed bytes, or nil if it's gone.
func ReadSegment(dir, name string) []byte {
	if data, err := os.ReadFile(filepath.Join(dir, name)); err == nil {
		return data
	}
	packed, err := os.ReadFile(filepath.Join(dir, name+Compressed))
	if err != nil {
		return nil
	}
	data, err := decoder.DecodeAll(packed, nil)
	if err != nil {
		return nil
	}
	return data
}

func compressSegment(dir, name string) {
	file := filepath.Join(dir, name)
	target := file + Compressed
	data, err := os.ReadFile(file)
	if err != nil {
		return
	}
	if err := os.WriteFile(target+".tmp", encoder.EncodeAll(data, make([]byte, 0, len(data)/4)), 0o644); err != nil {
		_ = os.Remove(target + ".tmp")
		return
	}
	if err := os.Rename(target+".tmp", target); err != nil {
		_ = os.Remove(target + ".tmp")
		return
	}
	_ = os.Remove(file)
}

// CompressRotated compresses every live segment but the newest.
func CompressRotated(dir string) {
	live := ListSegments(dir)
	if len(live) == 0 {
		return
	}
	for _, name := range live[:len(live)-1] {
		if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
			compressSegment(dir, name)
		}
	}
}

// Writer appends a process's output to its log folder, splitting raw chunks into lines per
// stream. Safe for concurrent use.
type Writer struct {
	mu           sync.Mutex
	dir          string
	deploymentID string
	partial      map[string]string
	seg          *segment
}

type segment struct {
	path  string
	day   string
	seq   int
	bytes int64
}

func NewWriter(dir, deploymentID string) *Writer {
	_ = os.MkdirAll(dir, 0o755)
	// Segments left live by an earlier run are compressed now.
	CompressRotated(dir)
	return &Writer{dir: dir, deploymentID: deploymentID, partial: map[string]string{}}
}

func splitLines(s string) []string {
	parts := strings.Split(s, "\n")
	for i, p := range parts[:len(parts)-1] {
		parts[i] = strings.TrimSuffix(p, "\r")
	}
	return parts
}

// Write takes raw output; complete lines are written, the rest waits for more.
func (w *Writer) Write(stream, chunk string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	lines := splitLines(w.partial[stream] + chunk)
	rest := lines[len(lines)-1]
	lines = lines[:len(lines)-1]
	if jsLen(rest) > MaxLineChars {
		lines = append(lines, rest)
		rest = ""
	}
	w.partial[stream] = rest
	for _, l := range lines {
		w.line(stream, l)
	}
}

// System writes an engine-authored line ("Restarting in 2s").
func (w *Writer) System(text string) { w.Line("system", text) }

func (w *Writer) Line(stream, text string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.line(stream, text)
}

// Flush writes out unterminated lines.
func (w *Writer) Flush() {
	w.mu.Lock()
	defer w.mu.Unlock()
	for _, stream := range []string{"stdout", "stderr"} {
		if w.partial[stream] != "" {
			w.line(stream, w.partial[stream])
		}
		w.partial[stream] = ""
	}
}

func jsLen(s string) int { return len(utf16.Encode([]rune(s))) }

// chunks splits text into pieces of at most MaxLineChars UTF-16 units.
func chunks(text string) []string {
	if jsLen(text) <= MaxLineChars {
		return []string{text}
	}
	var out []string
	units := utf16.Encode([]rune(text))
	for i := 0; i < len(units); i += MaxLineChars {
		end := min(i+MaxLineChars, len(units))
		out = append(out, string(utf16.Decode(units[i:end])))
	}
	return out
}

func (w *Writer) line(stream, text string) {
	for _, part := range chunks(text) {
		rec := Line{Ts: time.Now().UnixMilli(), Stream: stream, Text: part, DeploymentID: w.deploymentID}
		var buf bytes.Buffer
		enc := json.NewEncoder(&buf)
		enc.SetEscapeHTML(false) // as JSON.stringify writes it
		_ = enc.Encode(rec)
		w.append(buf.Bytes(), rec.Ts)
	}
}

func (w *Writer) append(data []byte, ts int64) {
	day := dayOf(ts)
	before := w.seg
	seg := w.seg
	if seg == nil || seg.day != day {
		seg = w.latestSegment(day)
	}
	if seg.bytes > 0 && seg.bytes+int64(len(data)) > SegmentMaxBytes {
		seg = w.segmentAt(day, seg.seq+1)
	}
	f, err := os.OpenFile(seg.path, os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o644)
	if err != nil {
		return
	}
	_, _ = f.Write(data)
	_ = f.Close()
	if before == nil || before.path != seg.path {
		CompressRotated(w.dir)
	}
	seg.bytes += int64(len(data))
	w.seg = seg
}

func (w *Writer) latestSegment(day string) *segment {
	seq := 0
	entries, _ := os.ReadDir(w.dir)
	for _, e := range entries {
		if m := segmentFile.FindStringSubmatch(e.Name()); m != nil && m[1] == day {
			n, _ := strconv.Atoi(m[2])
			seq = max(seq, n)
		}
	}
	// Only a compressed copy of that sequence left: don't reopen it.
	if _, err := os.Stat(filepath.Join(w.dir, name(day, seq)+Compressed)); err == nil {
		seq++
	}
	return w.segmentAt(day, seq)
}

func (w *Writer) segmentAt(day string, seq int) *segment {
	path := filepath.Join(w.dir, name(day, seq))
	var size int64
	if info, err := os.Stat(path); err == nil {
		size = info.Size()
	}
	return &segment{path: path, day: day, seq: seq, bytes: size}
}

func name(day string, seq int) string { return fmt.Sprintf("%s-%04d.ndjson", day, seq) }
