package stats

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
)

// The test binary stands in for an app that keeps a CPU busy.
func TestMain(m *testing.M) {
	if os.Getenv("STATS_TEST_BUSY") == "1" {
		end := time.Now().Add(time.Minute)
		buf := make([]byte, 32<<20) // some memory to see
		for time.Now().Before(end) {
			buf[time.Now().Nanosecond()%len(buf)]++
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestParsers(t *testing.T) {
	info, ok := ParseProcStat("1234 (my (odd) app) S 1 1234 1234 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 1 0 100 1000000 300 18446744073709551615", 100, 4096)
	if !ok || info.PPID != 1 || info.CPUMs != 3000 || info.Memory != 300*4096 {
		t.Fatalf("%+v %v", info, ok)
	}
	for in, want := range map[string]float64{"01:02": 62_000, "1:00:00": 3_600_000, "2-00:00:01": 2*86_400_000 + 1000, "00:01.50": 1500} {
		if got := ParsePsTime(in); got != want {
			t.Errorf("%s: %v", in, got)
		}
	}
	table := ProcessTable{1: {PPID: 0}, 10: {PPID: 1}, 11: {PPID: 10}, 12: {PPID: 10}, 20: {PPID: 1}, 13: {PPID: 13}}
	if tree := Tree(table, 10); len(tree) != 3 {
		t.Fatal(tree)
	}
	if Tree(table, 99) != nil {
		t.Fatal("a missing root has no tree")
	}
}

func TestSamplesARunningAppsTree(t *testing.T) {
	self, _ := os.Executable()
	cmd := exec.Command(self)
	cmd.Env = append(os.Environ(), "STATS_TEST_BUSY=1")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Kill(); _ = cmd.Wait() }()
	pid := cmd.Process.Pid
	started := time.Now().UnixMilli()
	s := &Service{States: func() map[string]supervisor.State {
		return map[string]supervisor.State{"svc": {ID: "svc", Pid: &pid, State: "running", Restarts: 2, StartedAt: &started}}
	}}
	first := s.Get("ws", "svc", "native")
	time.Sleep(1500 * time.Millisecond)
	s.Sample()
	got := s.Get("ws", "svc", "native")
	if !first.Running || got.Pid == nil || *got.Pid != pid || got.Restarts != 2 || got.Processes != 1 || len(got.History) != 2 {
		t.Fatalf("%+v", got)
	}
	// About one core busy, and the 32 MiB it touched.
	if got.CPU == nil || *got.CPU < 30 || got.Memory == nil || *got.Memory < 8<<20 || got.Host.Cores < 1 || got.Host.Memory <= 0 {
		t.Fatalf("cpu %v memory %v host %+v", *got.CPU, *got.Memory, got.Host)
	}
}

func TestRecorderRollsUpAndReads(t *testing.T) {
	database, err := db.Open(filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	now := time.Date(2026, 12, 8, 10, 30, 0, 0, time.UTC)
	r := &Recorder{DB: database, Now: func() time.Time { return now }}
	ctx := context.Background()
	base := now.Add(-2 * time.Hour).UnixMilli()
	for i := int64(0); i < 4; i++ {
		r.Add("svc", "ws", Sample{T: base + i*minute, CPU: float64(10 * (i + 1)), Memory: 100 * (i + 1)})
	}
	r.Add("svc", "ws", Sample{T: now.UnixMilli() - 1000, CPU: 50, Memory: 500})
	r.Tick(ctx)
	h, err := r.Read(ctx, "ws", "svc", "24h")
	if err != nil || h.Resolution != "minute" || len(h.Points) != 5 || h.Points[0].CPU != 10 || h.Points[3].Memory != 400 {
		t.Fatalf("%+v %v", h, err)
	}
	// The hour rolled up from its minutes: averages weighted by samples, the highest peaks.
	week, _ := r.Read(ctx, "ws", "svc", "7d")
	if week.Resolution != "hour" || len(week.Points) != 2 || week.Points[0].CPU != 25 || week.Points[0].CPUMax != 40 || week.Points[0].MemoryMax != 400 {
		t.Fatalf("%+v", week)
	}
	r.Forget(ctx, []string{"svc"})
	if gone, _ := r.Read(ctx, "ws", "svc", "30d"); len(gone.Points) != 0 {
		t.Fatalf("%+v", gone)
	}
}

// Docker apps come from their container samples: unknown stays unknown, a stopped app is idle,
// and an app moved between drivers starts over.
func TestContainerApps(t *testing.T) {
	cpu, mem, procs, started := 12.34, int64(64<<20), 3, time.Now().UnixMilli()
	samples := map[string]*ContainerSample{
		"web":     {Status: "running", StartedAt: &started, Restarts: 1, CPUPercent: &cpu, MemoryBytes: &mem, ProcessCount: &procs},
		"unknown": {Status: "running"},
		"stopped": {Status: "stopped", Restarts: 4},
	}
	var docker error
	s := &Service{Containers: func(_ context.Context, ws string) (map[string]*ContainerSample, error) {
		if ws != "ws" {
			t.Errorf("workspace %q", ws)
		}
		return samples, docker
	}}
	web := s.Get("ws", "web", "docker")
	if !web.Running || web.Pid != nil || web.StartedAt == nil || *web.StartedAt != started || web.Restarts != 1 || web.Processes != 3 ||
		web.CPU == nil || *web.CPU != 12.3 || web.Memory == nil || *web.Memory != mem {
		t.Fatalf("%+v", web)
	}
	if u := s.Get("ws", "unknown", "docker"); !u.Running || u.CPU != nil || u.Memory != nil {
		t.Fatalf("unknown must not be zero: %+v", u)
	}
	st := s.Get("ws", "stopped", "docker")
	if st.Running || st.CPU != nil || st.Restarts != 4 || len(st.History) == 0 || st.History[len(st.History)-1].CPU != 0 {
		t.Fatalf("%+v", st)
	}
	// Docker goes away: the numbers become unknown.
	docker = context.DeadlineExceeded
	s.Sample()
	if w := s.Get("ws", "web", "docker"); w.CPU != nil {
		t.Fatalf("Docker unreachable must leave the numbers unknown: %+v", w)
	}
	// The app moves to the native driver: the container history doesn't follow it.
	if n := s.Get("ws", "web", "native"); n.Running || len(n.History) != 1 || n.History[0].Memory != 0 {
		t.Fatalf("%+v", n)
	}
}

// A sample under way (another app's, or the background sampler's) when an app is first asked for:
// with a slow process table (Windows) the answer must wait for a sample, not come back empty.
func TestGetWaitsForASampleUnderWay(t *testing.T) {
	pid, other, started := 4242, 4343, time.Now().UnixMilli()
	s := &Service{
		States: func() map[string]supervisor.State {
			return map[string]supervisor.State{
				"svc":   {ID: "svc", Pid: &pid, State: "running", StartedAt: &started},
				"other": {ID: "other", Pid: &other, State: "running", StartedAt: &started},
			}
		},
		ReadTable: func() (ProcessTable, error) {
			time.Sleep(300 * time.Millisecond)
			return ProcessTable{pid: {PPID: 1, Memory: 50 << 20}, other: {PPID: 1, Memory: 1 << 20}}, nil
		},
	}
	go s.Get("ws", "other", "native") // holds the sampler for 300 ms
	time.Sleep(50 * time.Millisecond)
	got := s.Get("ws", "svc", "native")
	if len(got.History) == 0 || got.Memory == nil || *got.Memory != 50<<20 || got.Processes != 1 {
		t.Fatalf("%+v", got)
	}
}
