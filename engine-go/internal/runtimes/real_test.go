package runtimes

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

// Against nodejs.org (SELFHOST_NODE_DOWNLOAD_TEST=1): a real Node is downloaded, verified and runs.
func TestRealNodeDownload(t *testing.T) {
	if os.Getenv("SELFHOST_NODE_DOWNLOAD_TEST") != "1" {
		t.Skip("set SELFHOST_NODE_DOWNLOAD_TEST=1 to download Node from nodejs.org")
	}
	var logs []string
	rt, err := (&Node{DataDir: t.TempDir()}).Ensure(context.Background(), &contract.PlanRuntime{Name: "node", Version: "22"},
		native.RuntimeOptions{Log: func(l string) { logs = append(logs, l) }})
	if err != nil {
		t.Fatal(err, logs)
	}
	cmd, args, _ := rt.Resolve(contract.Step{Command: "node", Args: []string{"-p", "process.version"}})
	out, err := exec.Command(cmd, args...).Output()
	if err != nil || !strings.HasPrefix(string(out), "v22.") || rt.Source != "managed" {
		t.Fatal(string(out), err, logs)
	}
	t.Log(strings.Join(logs, " | "), "→", strings.TrimSpace(string(out)))
}
