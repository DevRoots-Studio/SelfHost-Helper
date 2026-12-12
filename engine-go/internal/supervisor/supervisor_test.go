package supervisor

import (
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/logs"
)

// The test binary doubles as the app the supervisor runs.
func TestMain(m *testing.M) {
	switch os.Getenv("SUPERVISOR_TEST_CHILD") {
	case "sleep":
		fmt.Println("hello from child", os.Getenv("GREETING"))
		time.Sleep(time.Minute)
		os.Exit(0)
	case "fail":
		fmt.Fprintln(os.Stderr, "boom")
		os.Exit(3)
	}
	os.Exit(m.Run())
}

func TestPolicy(t *testing.T) {
	if Backoff(1) != time.Second || Backoff(3) != 4*time.Second || Backoff(20) != 30*time.Second {
		t.Fatal("backoff")
	}
	now := time.Now()
	one := 1
	zero := 0
	if d := decide("on-failure", &zero, false, nil, 0, now); d.Restart || d.State != "exited" {
		t.Fatal(d)
	}
	if d := decide("on-failure", &one, false, []time.Time{now}, 1, now); !d.Restart || d.Delay != time.Second {
		t.Fatal(d)
	}
	five := []time.Time{now, now, now, now, now}
	if d := decide("always", &one, false, five, 5, now); d.Restart || d.State != "crashed" {
		t.Fatal(d)
	}
	if d := decide("always", &one, true, five, 5, now); d.State != "exited" {
		t.Fatal(d)
	}
}

func pipePath(t *testing.T) string {
	if runtime.GOOS == "windows" {
		return fmt.Sprintf(`\\.\pipe\selfhost-test-%d`, time.Now().UnixNano())
	}
	dir, err := os.MkdirTemp("", "sv")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	return filepath.Join(dir, "s.sock")
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if ok() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestServerRunsAndStopsApps(t *testing.T) {
	pipe := pipePath(t)
	srv, err := Listen(pipe, "test")
	if err != nil {
		t.Fatal(err)
	}
	defer srv.Close(true, time.Second)

	states := make(chan State, 100)
	client, err := Connect(pipe, func(s State) { states <- s })
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if client.Version != "test" || client.Pid != os.Getpid() || client.Processes == nil {
		t.Fatalf("%+v", client)
	}

	self, _ := os.Executable()
	logDir := t.TempDir()
	env := map[string]string{"SUPERVISOR_TEST_CHILD": "sleep", "GREETING": "hi"}
	if runtime.GOOS == "windows" {
		env["SystemRoot"] = os.Getenv("SystemRoot")
	}
	spec := Spec{ID: "svc", Command: self, Args: []string{}, Cwd: logDir, Env: env, RestartPolicy: "on-failure", LogDir: logDir, DeploymentID: "d1"}
	if err := client.Start(spec); err != nil {
		t.Fatal(err)
	}
	if err := client.Start(spec); err == nil || err.(*Error).Code != "ALREADY_RUNNING" {
		t.Fatalf("second start: %v", err)
	}
	waitFor(t, "the child's output", func() bool {
		for _, l := range logs.Tail(logDir, 10).Lines {
			if l.Text == "hello from child hi" && l.DeploymentID == "d1" {
				return true
			}
		}
		return false
	})
	list, _ := client.List()
	if len(list) != 1 || list[0].State != "running" || list[0].Pid == nil {
		t.Fatalf("%+v", list)
	}
	if err := client.Stop("svc", 2*time.Second); err != nil {
		t.Fatal(err)
	}
	list, _ = client.List()
	if list[0].State != "exited" {
		t.Fatalf("%+v", list)
	}
	if err := client.Stop("nope", 0); err == nil || err.(*Error).Code != "NOT_FOUND" {
		t.Fatalf("stop unknown: %v", err)
	}
	sawRunning := false
	for len(states) > 0 {
		if (<-states).State == "running" {
			sawRunning = true
		}
	}
	if !sawRunning {
		t.Fatal("no state events")
	}
}

func TestCrashLoopGivesUp(t *testing.T) {
	logDir := t.TempDir()
	m := NewManager(nil)
	self, _ := os.Executable()
	env := map[string]string{"SUPERVISOR_TEST_CHILD": "fail"}
	if runtime.GOOS == "windows" {
		env["SystemRoot"] = os.Getenv("SystemRoot")
	}
	if err := m.Start(Spec{ID: "x", Command: self, Cwd: logDir, Env: env, RestartPolicy: "never", LogDir: logDir}); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "crashed", func() bool { l := m.List(); return l[0].State == "crashed" })
	if l := m.List(); l[0].ExitCode == nil || *l[0].ExitCode != 3 {
		t.Fatalf("%+v", l)
	}
	text := ""
	for _, l := range logs.Tail(logDir, 10).Lines {
		text += l.Text + "\n"
	}
	if !strings.Contains(text, "boom") || !strings.Contains(text, "Exited with code 3") {
		t.Fatal(text)
	}
	if err := m.Start(Spec{ID: "y", Command: filepath.Join(logDir, "missing"), Cwd: logDir, RestartPolicy: "never", LogDir: logDir}); err != nil {
		t.Fatal(err)
	}
	if l := m.List(); l[1].State != "crashed" {
		t.Fatalf("%+v", l)
	}
}
