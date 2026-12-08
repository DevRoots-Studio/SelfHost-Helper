package stats

import (
	"unsafe"

	"golang.org/x/sys/windows"
)

var getProcessMemoryInfo = windows.NewLazySystemDLL("kernel32.dll").NewProc("K32GetProcessMemoryInfo")

// processMemoryCounters is PROCESS_MEMORY_COUNTERS.
type processMemoryCounters struct {
	cb                         uint32
	pageFaultCount             uint32
	peakWorkingSetSize         uintptr
	workingSetSize             uintptr
	quotaPeakPagedPoolUsage    uintptr
	quotaPagedPoolUsage        uintptr
	quotaPeakNonPagedPoolUsage uintptr
	quotaNonPagedPoolUsage     uintptr
	pagefileUsage              uintptr
	peakPagefileUsage          uintptr
}

// ReadProcessTable takes a snapshot of every process with its parent, then reads the working set
// and CPU time of those this user may query (the apps it runs always are).
func ReadProcessTable() (ProcessTable, error) {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, err
	}
	defer windows.CloseHandle(snap)
	table := ProcessTable{}
	var entry windows.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	for err = windows.Process32First(snap, &entry); err == nil; err = windows.Process32Next(snap, &entry) {
		info := ProcessInfo{PPID: int(entry.ParentProcessID)}
		if h, err := windows.OpenProcess(windows.PROCESS_QUERY_LIMITED_INFORMATION, false, entry.ProcessID); err == nil {
			var created, exited, kernel, user windows.Filetime
			if windows.GetProcessTimes(h, &created, &exited, &kernel, &user) == nil {
				// 100 ns units.
				ticks := uint64(kernel.HighDateTime)<<32 | uint64(kernel.LowDateTime)
				ticks += uint64(user.HighDateTime)<<32 | uint64(user.LowDateTime)
				info.CPUMs = float64(ticks) / 10_000
			}
			var mem processMemoryCounters
			mem.cb = uint32(unsafe.Sizeof(mem))
			if ok, _, _ := getProcessMemoryInfo.Call(uintptr(h), uintptr(unsafe.Pointer(&mem)), uintptr(mem.cb)); ok != 0 {
				info.Memory = int64(mem.workingSetSize)
			}
			windows.CloseHandle(h)
		}
		table[int(entry.ProcessID)] = info
	}
	return table, nil
}
