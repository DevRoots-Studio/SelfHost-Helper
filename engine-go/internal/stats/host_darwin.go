package stats

import (
	"runtime"

	"golang.org/x/sys/unix"
)

// hostMemory is the cores and memory (free pages, as Node's os.freemem counts them).
func hostMemory() (cores int, total, free int64) {
	cores = runtime.NumCPU()
	if n, err := unix.SysctlUint64("hw.memsize"); err == nil {
		total = int64(n)
	}
	if pages, err := unix.SysctlUint32("vm.page_free_count"); err == nil {
		free = int64(pages) * int64(unix.Getpagesize())
	}
	return
}
