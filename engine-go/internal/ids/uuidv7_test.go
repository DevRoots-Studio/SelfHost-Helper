package ids

import (
	"regexp"
	"strconv"
	"strings"
	"testing"
)

var shape = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)

func TestUUIDv7(t *testing.T) {
	prev := ""
	for i := 0; i < 5000; i++ {
		id := uuidAt(1_700_000_000_000)
		if !shape.MatchString(id) {
			t.Fatalf("bad shape %q", id)
		}
		if id <= prev {
			t.Fatalf("not increasing: %s after %s", id, prev)
		}
		prev = id
	}
	ms, _ := strconv.ParseInt(strings.ReplaceAll(UUIDv7(), "-", "")[:12], 16, 64)
	if ms < 1_700_000_000_000 {
		t.Fatalf("timestamp %d", ms)
	}
}
