package stats

import (
	"strconv"
	"strings"
)

// ProcessInfo is one process: its parent, resident memory (bytes) and CPU time used (ms).
type ProcessInfo struct {
	PPID   int
	Memory int64
	CPUMs  float64
}

// ProcessTable is every process on the machine, by pid.
type ProcessTable map[int]ProcessInfo

// ParseProcStat reads /proc/<pid>/stat: the fields after the `(comm)` part, which may contain
// spaces.
func ParseProcStat(stat string, hz, pageSize float64) (ProcessInfo, bool) {
	i := strings.LastIndexByte(stat, ')')
	if i < 0 || i+2 > len(stat) {
		return ProcessInfo{}, false
	}
	rest := strings.Split(stat[i+2:], " ")
	// rest[0] is the state (field 3), so field N is rest[N-3].
	if len(rest) < 22 {
		return ProcessInfo{}, false
	}
	ppid, e1 := strconv.Atoi(rest[1])
	utime, e2 := strconv.ParseFloat(rest[11], 64)
	stime, e3 := strconv.ParseFloat(rest[12], 64)
	rss, e4 := strconv.ParseFloat(rest[21], 64)
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil {
		return ProcessInfo{}, false
	}
	return ProcessInfo{PPID: ppid, Memory: int64(rss * pageSize), CPUMs: (utime + stime) / hz * 1000}, true
}

// ParsePsTime reads ps's `[[dd-]hh:]mm:ss[.cc]` as milliseconds.
func ParsePsTime(t string) float64 {
	days, clock := "0", t
	if d, c, ok := strings.Cut(t, "-"); ok {
		days, clock = d, c
	}
	parts := strings.Split(clock, ":")
	var seconds float64
	unit := 1.0
	for i := len(parts) - 1; i >= 0 && unit <= 3600; i-- {
		v, _ := strconv.ParseFloat(parts[i], 64)
		seconds += v * unit
		unit *= 60
	}
	d, _ := strconv.ParseFloat(days, 64)
	return (d*86_400 + seconds) * 1000
}

// Tree is the process and all of its descendants.
func Tree(table ProcessTable, root int) []int {
	children := map[int][]int{}
	for pid, info := range table {
		if pid != info.PPID {
			children[info.PPID] = append(children[info.PPID], pid)
		}
	}
	if _, ok := table[root]; !ok {
		return nil
	}
	var out []int
	stack := []int{root}
	seen := map[int]bool{}
	for len(stack) > 0 {
		pid := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if seen[pid] {
			continue
		}
		seen[pid] = true
		out = append(out, pid)
		stack = append(stack, children[pid]...)
	}
	return out
}
