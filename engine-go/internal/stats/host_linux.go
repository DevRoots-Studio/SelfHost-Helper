package stats

import (
	"os"
	"runtime"
	"strconv"
	"strings"
)

// hostMemory is the cores and memory (free = MemAvailable, as Node's os.freemem reads it).
func hostMemory() (cores int, total, free int64) {
	cores = runtime.NumCPU()
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return
	}
	for _, line := range strings.Split(string(raw), "\n") {
		f := strings.Fields(line)
		if len(f) < 2 {
			continue
		}
		kb, _ := strconv.ParseInt(f[1], 10, 64)
		switch f[0] {
		case "MemTotal:":
			total = kb * 1024
		case "MemAvailable:":
			free = kb * 1024
		}
	}
	return
}
