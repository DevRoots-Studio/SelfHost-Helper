package stats

import (
	"context"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// ReadProcessTable asks ps (macOS has no /proc).
func ReadProcessTable() (ProcessTable, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ps", "-A", "-o", "pid=,ppid=,rss=,time=").Output()
	if err != nil {
		return nil, err
	}
	table := ProcessTable{}
	for _, line := range strings.Split(string(out), "\n") {
		f := strings.Fields(line)
		if len(f) < 4 {
			continue
		}
		pid, e1 := strconv.Atoi(f[0])
		ppid, e2 := strconv.Atoi(f[1])
		rss, e3 := strconv.ParseInt(f[2], 10, 64)
		if e1 != nil || e2 != nil || e3 != nil {
			continue
		}
		table[pid] = ProcessInfo{PPID: ppid, Memory: rss * 1024, CPUMs: ParsePsTime(f[3])}
	}
	return table, nil
}
