package logs

import (
	"os"
	"path/filepath"
	"time"
)

// Prune deletes a service's oldest log segments while they are older than maxAge or the logs
// are bigger than maxBytes (ADR-0028). The newest segment is always kept. Returns how many
// segments it deleted.
func Prune(dir string, maxAge time.Duration, maxBytes int64, now time.Time) int {
	type entry struct {
		file  string
		size  int64
		mtime time.Time
	}
	var entries []entry
	var total int64
	for _, name := range ListSegments(dir) {
		for _, file := range []string{name, name + Compressed} {
			if st, err := os.Stat(filepath.Join(dir, file)); err == nil {
				entries = append(entries, entry{file, st.Size(), st.ModTime()})
				total += st.Size()
				break
			}
		}
	}
	if len(entries) == 0 {
		return 0
	}
	removed := 0
	for _, e := range entries[:len(entries)-1] {
		if now.Sub(e.mtime) <= maxAge && total <= maxBytes {
			break
		}
		// Oldest first; a segment inside the age limit can still go for size.
		_ = os.Remove(filepath.Join(dir, e.file))
		total -= e.size
		removed++
	}
	return removed
}
