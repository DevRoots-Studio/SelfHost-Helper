package stats

import (
	"os"
	"strconv"
)

// ReadProcessTable reads /proc. USER_HZ is 100 on every mainstream kernel.
func ReadProcessTable() (ProcessTable, error) {
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil, err
	}
	page := float64(os.Getpagesize())
	table := ProcessTable{}
	for _, e := range entries {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		raw, err := os.ReadFile("/proc/" + e.Name() + "/stat")
		if err != nil {
			continue // exited while reading
		}
		if info, ok := ParseProcStat(string(raw), 100, page); ok {
			table[pid] = info
		}
	}
	return table, nil
}
