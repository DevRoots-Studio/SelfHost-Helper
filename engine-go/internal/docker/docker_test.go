package docker

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

func TestParse(t *testing.T) {
	for in, want := range map[string]string{
		`{"Status":"running"}`: "running", `{"Status":"running","Health":{"Status":"unhealthy"}}`: "degraded",
		`{"Status":"exited","ExitCode":0}`: "stopped", `{"Status":"exited","ExitCode":3}`: "crashed",
		`{"Status":"created"}`: "starting", `{"Status":"dead"}`: "crashed", `nope`: "unknown",
	} {
		if got := ParseState(in); got != want {
			t.Error(in, got)
		}
	}
	docker := ParseStats(`{"ID":"abc","CPUPerc":"1.41%","MemUsage":"9.5MiB / 15GiB","PIDs":"7"}`)
	if *docker.CPUPercent != 1.41 || *docker.MemoryBytes != 9961472 || *docker.ProcessCount != 7 {
		t.Fatal(docker)
	}
	podman := ParseStats(`{"ContainerID":"def","CPU":2.5,"MemUsage":1000,"PIDs":3}`)
	if *podman.CPUPercent != 2.5 || *podman.MemoryBytes != 1000 || *podman.ProcessCount != 3 {
		t.Fatal(podman)
	}
	if unknown := ParseStats(`{"CPUPerc":"--","MemUsage":"-- / --"}`); unknown.CPUPercent != nil || unknown.MemoryBytes != nil || unknown.ProcessCount != nil {
		t.Fatal("unknown values must stay unknown, never zero")
	}
	if StatsContainerID(`{"ContainerID":"def"}`) != "def" {
		t.Fatal("podman id")
	}
	chunk, ok := ParseLogLine("2024-11-28T10:00:00.123456789Z hello world", "stdout", time.Now())
	if !ok || chunk.Text != "hello world" || chunk.At.UnixMilli() != 1732788000123 {
		t.Fatal(chunk)
	}
	if _, ok := ParseLogLine("", "stdout", time.Now()); ok {
		t.Fatal("empty line")
	}
	if id, st, ok := ParsePsLine("svc\texited\tExited (1) 2 minutes ago"); !ok || id != "svc" || st != "crashed" {
		t.Fatal(id, st)
	}
	if _, st, _ := ParsePsLine("svc\trunning\tUp 3 minutes (unhealthy)"); st != "degraded" {
		t.Fatal(st)
	}
	if ContainerName("Abc_1/x") != "selfhost-abc_1-x" || ImageName("s", "") != "selfhost/s:latest" {
		t.Fatal(ContainerName("Abc_1/x"))
	}
	if ExposedPort("FROM x\n  expose 3000/tcp\nEXPOSE 4000") != 3000 || ExposedPort("FROM x") != 0 {
		t.Fatal("expose")
	}
}

// The same Dockerfile as the TypeScript driver for every kind of plan, so an app builds the same
// image whichever engine deploys it.
func TestDockerfilesMatchTheTypeScriptDriver(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("no node")
	}
	_, file, _, _ := runtime.Caller(0)
	generator := filepath.Join(filepath.Dir(file), "..", "..", "..", "plugins", "drivers", "docker", "src", "image", "dockerfile.ts")
	if _, err := os.Stat(generator); err != nil {
		t.Skip("no TypeScript driver here")
	}
	step := func(command string, args ...string) map[string]any {
		return map[string]any{"command": command, "args": append([]string{}, args...)}
	}
	rt := func(name, version string) map[string]any {
		return map[string]any{"name": name, "version": version, "source": "managed"}
	}
	port := func(target int) []any {
		return []any{map[string]any{"name": "http", "protocol": "http", "target": target}}
	}
	base := func(extra map[string]any) map[string]any {
		p := map[string]any{"detector": "x", "confidence": 1, "install": []any{}, "build": []any{}, "workdir": ".",
			"ports": []any{}, "env": []any{}, "notes": []any{}}
		for k, v := range extra {
			p[k] = v
		}
		return p
	}
	cwd := "web"
	yes := true
	plans := []map[string]any{
		base(map[string]any{"runtime": rt("node", "22"), "start": step("node", "server.js")}),
		base(map[string]any{"runtime": rt("node", "22"), "packageManager": "pnpm@9.1.0",
			"install": []any{step("pnpm", "install", "--frozen-lockfile")}, "build": []any{step("pnpm", "build")},
			"start": step("pnpm", "start"), "workdir": "apps/web"}),
		base(map[string]any{"runtime": rt("node", "20"), "packageManager": "pnpm", "start": step("pnpm", "start")}),
		base(map[string]any{"runtime": rt("node", "20"), "packageManager": "yarn@4.1.0", "start": step("yarn", "start")}),
		base(map[string]any{"runtime": rt("node", "20"), "packageManager": "yarn@1.22.0", "start": step("yarn", "start")}),
		base(map[string]any{"runtime": rt("python", "3.12"), "install": []any{step("uv", "sync")},
			"start": step("uvicorn", "main:app", "--host", "${HOST}", "--port", "${PORT}"), "ports": port(9000)}),
		base(map[string]any{"runtime": rt("python", "3.12"), "start": step("gunicorn", "-b", "${HOST}:${PORT}")}),
		base(map[string]any{"runtime": rt("go", "1.23"), "build": []any{step("go", "build", "-o", "app", ".")}, "start": step("./app")}),
		base(map[string]any{"runtime": rt("java", "21"), "packageManager": "maven@3.9.9", "start": step("java", "-jar", "x.jar")}),
		base(map[string]any{"runtime": rt("java", "17"), "packageManager": "gradle@8.10", "start": step("java", "-jar", "x.jar")}),
		base(map[string]any{"runtime": rt("java", "21"), "start": step("java", "-jar", "x.jar")}),
		base(map[string]any{"runtime": rt("dotnet", "8.0"), "start": step("dotnet", "run")}),
		base(map[string]any{"runtime": rt("rust", "stable"), "start": step("./target/release/app")}),
		base(map[string]any{"runtime": rt("rust", "1.82.0"), "start": step("./app")}),
		base(map[string]any{"runtime": rt("rust", "nightly-2024-01-01"), "start": step("./app")}),
		base(map[string]any{"runtime": rt("php", "8.3"), "packageManager": "composer",
			"install": []any{step("composer", "install")}, "start": step("php", "-S", "${HOST}:${PORT}")}),
		base(map[string]any{"runtime": rt("ruby", "3.3"), "start": step("bundle", "exec", "puma")}),
		base(map[string]any{"runtime": map[string]any{"name": "custom/img", "version": "1.2", "source": "image"}, "start": step("run")}),
		base(map[string]any{"start": map[string]any{"command": "echo $HOME && run", "args": []string{"'a b'", "<c>&"}, "shell": yes}}),
		base(map[string]any{"runtime": rt("node", "22"), "build": []any{map[string]any{"command": "npm", "args": []string{"run", "build"}, "cwd": cwd}},
			"start": map[string]any{"command": "node", "args": []string{"index.js"}, "cwd": "server"}, "workdir": "pkg"}),
		base(map[string]any{"staticOutput": "public"}),
		base(map[string]any{"staticOutput": "dist", "workdir": "site", "runtime": rt("node", "22"),
			"install": []any{step("npm", "ci")}, "build": []any{step("npm", "run", "build")}}),
		base(map[string]any{"runtime": rt("node", "22")}),
		base(map[string]any{"runtime": rt("elixir", "1.17"), "start": step("mix", "run")}),
		base(map[string]any{"runtime": rt("bun", "1.1"), "start": step("bun", "run", "index.ts")}),
	}
	raw, _ := json.Marshal(plans)
	script := filepath.Join(t.TempDir(), "gen.mjs")
	_ = os.WriteFile(script, []byte(`
const { generateDockerfile } = await import(new URL("file://" + process.argv[2]).href);
const plans = JSON.parse(process.argv[3]);
console.log(JSON.stringify(plans.map((p) => { try { return generateDockerfile(p); } catch (e) { return { error: e.message }; } })));
`), 0o644)
	out, err := exec.Command(node, "--no-warnings", script, filepath.ToSlash(generator), string(raw)).CombinedOutput()
	if err != nil {
		t.Fatal(string(out), err)
	}
	var want []struct {
		Dockerfile string `json:"dockerfile"`
		FixedPort  int    `json:"fixedPort"`
		Error      string `json:"error"`
	}
	if err := json.Unmarshal(out, &want); err != nil {
		t.Fatal(string(out))
	}
	for i, p := range plans {
		var plan contract.Plan
		b, _ := json.Marshal(p)
		_ = json.Unmarshal(b, &plan)
		got, err := GenerateDockerfile(plan)
		if want[i].Error != "" {
			if err == nil || err.Error() != want[i].Error {
				t.Errorf("plan %d: error %v, want %q", i, err, want[i].Error)
			}
			continue
		}
		if err != nil || got.Dockerfile != want[i].Dockerfile || got.FixedPort != want[i].FixedPort {
			t.Errorf("plan %d:\n%s(%d, %v)\nwant\n%s(%d)", i, got.Dockerfile, got.FixedPort, err, want[i].Dockerfile, want[i].FixedPort)
		}
	}
	if !strings.Contains(DefaultDockerignore, "**/obj") {
		t.Fatal("dockerignore")
	}
}
