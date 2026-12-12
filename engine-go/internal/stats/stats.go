// Package stats is CPU and memory of each app (ADR-0030, ADR-0050): a native app's process tree
// from the machine's process table, a Docker app's container from Docker. Running apps are sampled every 10 s for their history; an
// app someone is looking at, every few seconds.
package stats

import (
	"context"
	"math"
	"runtime"
	"sync"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
)

const (
	keep     = 150              // live samples kept per app
	idle     = 30 * time.Second // stop watching an app this long after the last time it was asked for
	recordMs = 10 * time.Second
)

// Interval is how often a watched app is sampled (reading processes is slower on Windows).
var Interval = func() time.Duration {
	if runtime.GOOS == "windows" {
		return 3 * time.Second
	}
	return 2 * time.Second
}()

// Sample is one reading: CPU in percent of one core (over 100 on several), memory in bytes.
type Sample struct {
	T      int64   `json:"t"`
	CPU    float64 `json:"cpu"`
	Memory int64   `json:"memory"`
}

// Host is the computer's size.
type Host struct {
	Cores      int   `json:"cores"`
	Memory     int64 `json:"memory"`
	FreeMemory int64 `json:"freeMemory"`
}

// Stats is an app's CPU and memory now and over the last minutes.
type Stats struct {
	Running    bool     `json:"running"`
	Pid        *int     `json:"pid"`
	StartedAt  *int64   `json:"startedAt"`
	Restarts   int      `json:"restarts"`
	Processes  int      `json:"processes"`
	CPU        *float64 `json:"cpu"`
	Memory     *int64   `json:"memory"`
	History    []Sample `json:"history"`
	IntervalMs int64    `json:"intervalMs"`
	Host       Host     `json:"host"`
}

type track struct {
	workspaceID string
	// driver is where the app runs: native apps are read from the process table, others from
	// their driver.
	driver     string
	lastAsked  time.Time
	recording  bool
	history    []Sample
	previous   map[int]float64 // CPU time of each process in the tree at the previous sample
	previousAt int64
	processes  int
	// container is the latest sample of a container app (status, start, restarts).
	container *ContainerSample
	// measured: the latest sample had CPU and memory; unknown is never reported as 0 (ADR-0030).
	measured bool
}

// ContainerSample is one reading of an app's container.
type ContainerSample struct {
	Status       string
	StartedAt    *int64
	Restarts     int
	CPUPercent   *float64
	MemoryBytes  *int64
	ProcessCount *int
}

func live(c *ContainerSample) bool {
	return c != nil && (c.Status == "running" || c.Status == "degraded" || c.Status == "starting")
}

// Running is an app to record: a native one the supervisor runs, or any Docker app.
type Running struct{ ID, WorkspaceID, Driver string }

// Service samples apps.
type Service struct {
	// States are the supervisor's process states by service id; nil when it isn't running.
	States func() map[string]supervisor.State
	// Running lists the apps to record.
	Running func() []Running
	// Containers is one sample of every app container of a workspace, by service id (Docker).
	Containers func(ctx context.Context, workspaceID string) (map[string]*ContainerSample, error)
	ReadTable  func() (ProcessTable, error)
	Recorder   *Recorder
	Log        func(string)

	mu       sync.Mutex
	tracks   map[string]*track
	listedAt time.Time
	wake     chan struct{}
	sampling sync.Mutex
}

func (s *Service) init() {
	if s.tracks == nil {
		s.tracks = map[string]*track{}
		s.wake = make(chan struct{}, 1)
	}
}

func (s *Service) watched() bool {
	for _, t := range s.tracks {
		if time.Since(t.lastAsked) <= idle {
			return true
		}
	}
	return false
}

// Get is an app's stats; asking makes it watched (sampled every Interval for a while).
func (s *Service) Get(workspaceID, id, driver string) Stats {
	s.mu.Lock()
	s.init()
	t := s.tracks[id]
	if t != nil && t.driver != driver {
		// Moved between native and Docker: the old numbers describe something else.
		t = nil
	}
	if t == nil {
		t = newTrack(workspaceID, driver)
		s.tracks[id] = t
	}
	before := s.watched()
	t.lastAsked = time.Now()
	empty := len(t.history) == 0 && t.container == nil
	s.mu.Unlock()
	if !before {
		// Someone started watching: sample at the watching rate from now on.
		select {
		case s.wake <- struct{}{}:
		default:
		}
	}
	if empty {
		// Wait for a sample under way (the wake above may have started one) rather than answer
		// with nothing, then take one if this app still has none.
		s.sampling.Lock()
		s.mu.Lock()
		empty = len(t.history) == 0 && t.container == nil
		s.mu.Unlock()
		if empty {
			s.sample()
		}
		s.sampling.Unlock()
	}
	cores, total, free := hostMemory()
	s.mu.Lock()
	defer s.mu.Unlock()
	out := Stats{History: append([]Sample{}, t.history...), IntervalMs: Interval.Milliseconds(),
		Host: Host{Cores: cores, Memory: total, FreeMemory: free}}
	if t.driver != "native" {
		c := t.container
		out.Running = live(c)
		if c != nil {
			out.Restarts = c.Restarts
		}
		if out.Running {
			out.StartedAt = c.StartedAt
			if c.ProcessCount != nil {
				out.Processes = *c.ProcessCount
			}
			if n := len(t.history); n > 0 && t.measured {
				last := t.history[n-1]
				out.CPU, out.Memory = &last.CPU, &last.Memory
			}
		}
		return out
	}
	var state *supervisor.State
	if s.States != nil {
		if all := s.States(); all != nil {
			if st, ok := all[id]; ok {
				state = &st
			}
		}
	}
	if state != nil {
		out.Restarts = state.Restarts
		out.Running = state.State == "running" || state.State == "starting"
	}
	if out.Running {
		out.Pid, out.StartedAt, out.Processes = state.Pid, state.StartedAt, t.processes
		if n := len(t.history); n > 0 {
			last := t.history[n-1]
			out.CPU, out.Memory = &last.CPU, &last.Memory
		}
	}
	return out
}

// refreshRecording updates which apps are recorded, every minute.
func (s *Service) refreshRecording() {
	if s.Running == nil || time.Since(s.listedAt) < time.Minute {
		return
	}
	s.listedAt = time.Now()
	running := s.Running()
	ids := map[string]bool{}
	for _, r := range running {
		ids[r.ID] = true
		t := s.tracks[r.ID]
		if t == nil || t.driver != r.Driver {
			t = newTrack(r.WorkspaceID, r.Driver)
			s.tracks[r.ID] = t
		}
		t.recording = true
	}
	for id, t := range s.tracks {
		if !ids[id] {
			t.recording = false
		}
	}
}

func newTrack(workspaceID, driver string) *track {
	return &track{workspaceID: workspaceID, driver: driver, previous: map[int]float64{}}
}

// Sample reads every watched or recorded app once.
func (s *Service) Sample() {
	if !s.sampling.TryLock() {
		return
	}
	defer s.sampling.Unlock()
	s.sample()
}

// sample is Sample with s.sampling held.
func (s *Service) sample() {
	s.mu.Lock()
	s.init()
	s.refreshRecording()
	for id, t := range s.tracks {
		if !t.recording && time.Since(t.lastAsked) > idle {
			delete(s.tracks, id)
		}
	}
	var native []string
	containers := map[string][]string{} // by workspace
	for id, t := range s.tracks {
		if t.driver == "native" {
			native = append(native, id)
		} else {
			containers[t.workspaceID] = append(containers[t.workspaceID], id)
		}
	}
	s.mu.Unlock()
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		s.sampleContainers(containers)
	}()
	s.sampleNative(native)
	wg.Wait()
}

func (s *Service) push(id string, t *track, sample Sample, record bool) {
	t.history = append(t.history, sample)
	if len(t.history) > keep {
		t.history = t.history[len(t.history)-keep:]
	}
	// Only a running app's samples are history: a stopped one leaves a gap, not zeros.
	if record && s.Recorder != nil {
		s.Recorder.Add(id, t.workspaceID, sample)
	}
}

// sampleContainers reads Docker apps, one call per workspace.
func (s *Service) sampleContainers(byWorkspace map[string][]string) {
	if len(byWorkspace) == 0 || s.Containers == nil {
		return
	}
	for workspaceID, ids := range byWorkspace {
		samples, err := s.Containers(context.Background(), workspaceID)
		at := time.Now().UnixMilli()
		s.mu.Lock()
		for _, id := range ids {
			t := s.tracks[id]
			if t == nil {
				continue
			}
			if err != nil {
				// Docker isn't reachable: the numbers are unknown, not zero.
				t.measured = false
				continue
			}
			sample := samples[id]
			t.container = sample
			switch {
			case !live(sample):
				// A stopped app is truly idle: the chart goes on at zero, like for native apps.
				t.measured = true
				s.push(id, t, Sample{T: at}, false)
			case sample.CPUPercent != nil && sample.MemoryBytes != nil:
				t.measured = true
				s.push(id, t, Sample{T: at, CPU: math.Floor(*sample.CPUPercent*10+0.5) / 10, Memory: *sample.MemoryBytes}, t.recording)
			default:
				t.measured = false
			}
		}
		s.mu.Unlock()
		if err != nil && s.Log != nil {
			s.Log("Couldn't read container stats: " + err.Error())
		}
	}
}

// sampleNative reads native apps' process trees from the process table.
func (s *Service) sampleNative(ids []string) {
	if len(ids) == 0 {
		return
	}
	var states map[string]supervisor.State
	if s.States != nil {
		states = s.States()
	}
	livePid := func(id string) int {
		st, ok := states[id]
		if !ok || st.State == "exited" || st.State == "crashed" || st.Pid == nil {
			return 0
		}
		return *st.Pid
	}
	table := ProcessTable{}
	for _, id := range ids {
		if livePid(id) != 0 {
			read := s.ReadTable
			if read == nil {
				read = ReadProcessTable
			}
			var err error
			if table, err = read(); err != nil {
				if s.Log != nil {
					s.Log("Couldn't read process stats: " + err.Error())
				}
				return
			}
			break
		}
	}
	at := time.Now().UnixMilli()
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, id := range ids {
		t := s.tracks[id]
		if t == nil {
			continue
		}
		pid := livePid(id)
		var tree []int
		if pid != 0 {
			tree = Tree(table, pid)
		}
		var memory int64
		var cpuDelta float64
		current := map[int]float64{}
		for _, p := range tree {
			info := table[p]
			memory += info.Memory
			current[p] = info.CPUMs
			// A process new since the last sample counts from zero only after its first sample.
			if before, ok := t.previous[p]; ok {
				cpuDelta += math.Max(0, info.CPUMs-before)
			}
		}
		cpu := 0.0
		if t.previousAt > 0 && at > t.previousAt {
			cpu = math.Floor(cpuDelta/float64(at-t.previousAt)*1000+0.5) / 10
		}
		t.previous, t.previousAt, t.processes, t.measured = current, at, len(tree), true
		s.push(id, t, Sample{T: at, CPU: cpu, Memory: memory}, pid != 0 && t.recording)
	}
}

// Run samples until ctx ends: at the watching rate while someone looks at an app, else at the
// recording rate. The minutes under way are written when it stops.
func (s *Service) Run(ctx context.Context) {
	s.mu.Lock()
	s.init()
	wake := s.wake
	s.mu.Unlock()
	for {
		s.mu.Lock()
		next := recordMs
		if s.watched() {
			next = Interval
		}
		s.mu.Unlock()
		timer := time.NewTimer(next)
		select {
		case <-ctx.Done():
			timer.Stop()
			if s.Recorder != nil {
				s.Recorder.Flush()
			}
			return
		case <-wake:
			timer.Stop()
		case <-timer.C:
		}
		s.Sample()
		if s.Recorder != nil {
			s.Recorder.Tick(ctx)
		}
	}
}

// Forget stops tracking removed apps and drops their history.
func (s *Service) Forget(ctx context.Context, ids []string) {
	s.mu.Lock()
	for _, id := range ids {
		delete(s.tracks, id)
	}
	s.mu.Unlock()
	if s.Recorder != nil {
		s.Recorder.Forget(ctx, ids)
	}
}
