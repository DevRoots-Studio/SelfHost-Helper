package tools

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"
)

// The test binary stands in for a tool.
func TestMain(m *testing.M) {
	switch os.Getenv("TOOLS_TEST_AS") {
	case "fail":
		os.Stderr.WriteString("permission denied\n")
		os.Exit(3)
	case "chatty":
		os.Stdout.WriteString(strings.Repeat("x", 5000))
		os.Exit(0)
	case "slow":
		time.Sleep(time.Minute)
	}
	os.Exit(m.Run())
}

func TestRunReportsExitOutputAndTimeouts(t *testing.T) {
	self, _ := os.Executable()
	t.Setenv("TOOLS_TEST_AS", "fail")
	r, err := Run(context.Background(), self, nil, Options{})
	if err != nil || r.ExitCode != 3 || ClassifyOutput(r.Stderr) != "permission" {
		t.Fatal(r, err)
	}
	t.Setenv("TOOLS_TEST_AS", "chatty")
	r, err = Run(context.Background(), self, nil, Options{MaxOutput: 100})
	if err != nil || len(r.Stdout) != 100 || !r.Truncated {
		t.Fatal(len(r.Stdout), r.Truncated, err)
	}
	t.Setenv("TOOLS_TEST_AS", "slow")
	started := time.Now()
	if _, err := Run(context.Background(), self, nil, Options{Timeout: 300 * time.Millisecond}); err == nil || !strings.Contains(err.Error(), "took longer") {
		t.Fatal(err)
	}
	if time.Since(started) > 10*time.Second {
		t.Fatal("the timeout didn't stop it")
	}
}

func TestFind(t *testing.T) {
	if Find("definitely-not-a-tool-xyz") != "" {
		t.Fatal("found a tool that doesn't exist")
	}
}
