// Package ids makes the engine's identifiers (ADR-0024).
package ids

import (
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"sync"
	"time"
)

var (
	mu      sync.Mutex
	lastMs  int64
	counter uint16
)

// UUIDv7 is an RFC 9562 UUIDv7: a 48-bit epoch-ms timestamp, then a 12-bit counter that keeps
// ids made in the same millisecond strictly increasing, then 62 random bits. The same layout as
// the TypeScript engine's, so ids from both sort together.
func UUIDv7() string { return uuidAt(time.Now().UnixMilli()) }

func uuidAt(now int64) string {
	var b [16]byte
	_, _ = rand.Read(b[:])

	mu.Lock()
	if now > lastMs {
		lastMs = now
		counter = binary.BigEndian.Uint16(b[6:8]) & 0x7ff // random start, leaves headroom
	} else {
		counter++
		if counter > 0xfff {
			// Counter exhausted within one millisecond: borrow the next millisecond.
			lastMs++
			counter = 0
		}
	}
	ms, c := lastMs, counter
	mu.Unlock()

	b[0] = byte(ms >> 40)
	b[1] = byte(ms >> 32)
	b[2] = byte(ms >> 24)
	b[3] = byte(ms >> 16)
	b[4] = byte(ms >> 8)
	b[5] = byte(ms)
	b[6] = 0x70 | byte(c>>8)&0x0f // version 7
	b[7] = byte(c)
	b[8] = 0x80 | b[8]&0x3f // variant 10

	h := hex.EncodeToString(b[:])
	return h[0:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}
