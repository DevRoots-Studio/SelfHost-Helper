package api

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/docker"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/stats"
)

func latestState(t *testing.T, h http.Handler, token, projectID string) (string, map[string]any) {
	t.Helper()
	p := do(t, h, "GET", "/projects/"+projectID, "", token).body
	svc := p["services"].([]any)[0].(map[string]any)
	d, _ := svc["latestDeployment"].(map[string]any)
	state, _ := d["state"].(string)
	return state, svc
}

func waitDeployed(t *testing.T, h http.Handler, token, projectID string, timeout time.Duration) (string, map[string]any) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		state, svc := latestState(t, h, token, projectID)
		if state == "running" || state == "failed" || time.Now().After(deadline) {
			return state, svc
		}
		time.Sleep(200 * time.Millisecond)
	}
}

// Without Docker: the database is added, its deployment says why it can't run, and apps can
// still be given its address.
func TestDatabasesWithoutDocker(t *testing.T) {
	s := newServer(t)
	local := s.Handler(Local)
	token := owner(t, local)
	if c := do(t, local, "POST", "/databases", `{"engine":"redis","name":"Cache"}`, token); c.status != 412 {
		t.Fatal("no databases folder:", c)
	}
	s.Projects.DatabasesDir = t.TempDir()
	s.Projects.Runner.Docker = &docker.Driver{CLI: &docker.CLI{Binary: filepath.Join(t.TempDir(), "no-docker")}}
	s.Projects.Runner.DockerProblem = func(context.Context) string { return "Docker isn't running. Start Docker, then deploy again." }
	if c := do(t, local, "POST", "/databases", `{"engine":"oracle","name":"x"}`, token); c.status != 400 {
		t.Fatal(c)
	}
	created := do(t, local, "POST", "/databases", `{"engine":"redis","name":"Main Cache"}`, token)
	if created.status != 200 {
		t.Fatal(created)
	}
	svc := created.body["services"].([]any)[0].(map[string]any)
	if svc["kind"] != "database" || svc["driver"] != "docker" || svc["port"] == nil {
		t.Fatal(svc)
	}
	state, latest := waitDeployed(t, local, token, created.body["id"].(string), 10*time.Second)
	if state != "failed" || !strings.Contains(fmt.Sprint(latest["latestDeployment"]), "Docker isn't running") {
		t.Fatal(state, latest)
	}
	env := do(t, local, "GET", "/services/"+svc["id"].(string)+"/env", "", token).list
	if len(env) != 1 || env[0].(map[string]any)["key"] != "REDIS_PASSWORD" || env[0].(map[string]any)["secret"] != true {
		t.Fatal(env)
	}
	password := env[0].(map[string]any)["value"].(string)

	other := do(t, local, "POST", "/databases", `{"engine":"postgres","name":"Data"}`, token).body
	app := other["services"].([]any)[0].(map[string]any)["id"].(string)
	connected := do(t, local, "POST", "/services/"+app+"/database", `{"databaseId":"`+svc["id"].(string)+`"}`, token)
	want := fmt.Sprintf("redis://:%s@127.0.0.1:%v", password, svc["port"])
	found := false
	for _, v := range connected.list {
		row := v.(map[string]any)
		found = found || (row["key"] == "REDIS_URL" && row["value"] == want && row["secret"] == true)
	}
	if !found {
		t.Fatal(connected, want)
	}
	if c := do(t, local, "POST", "/services/"+svc["id"].(string)+"/database", `{"databaseId":"`+app+`x"}`, token); c.status != 404 {
		t.Fatal(c)
	}

	// Limits need Docker; switching to Docker needs it working.
	if c := do(t, local, "PATCH", "/services/"+app, `{"limits":{"cpus":1,"memoryMb":256}}`, token); c.status != 200 ||
		c.body["limits"].(map[string]any)["memoryMb"] != float64(256) {
		t.Fatal(c)
	}
	if c := do(t, local, "PATCH", "/services/"+app, `{"driver":"native"}`, token); c.status != 400 ||
		!strings.Contains(fmt.Sprint(c.body["message"]), "limits need Docker") {
		t.Fatal(c)
	}
	if c := do(t, local, "PATCH", "/services/"+app, `{"driver":"native","limits":{"cpus":null,"memoryMb":null}}`, token); c.status != 200 || c.body["driver"] != "native" {
		t.Fatal(c)
	}
	if c := do(t, local, "PATCH", "/services/"+app, `{"driver":"docker"}`, token); c.status != 400 ||
		!strings.Contains(fmt.Sprint(c.body["message"]), "Docker isn't running") {
		t.Fatal(c)
	}
}

func dockerWorks(t *testing.T) {
	t.Helper()
	if runtime.GOOS != "linux" && os.Getenv("SELFHOST_DOCKER_TEST") != "1" {
		t.Skip("real Docker runs on Linux, or with SELFHOST_DOCKER_TEST=1")
	}
	if err := exec.Command("docker", "version", "--format", "{{.Server.Version}}").Run(); err != nil {
		t.Skip("no Docker engine")
	}
}

// Against a real Docker engine: a database runs, answers with its password, and goes with its
// data; a static site is built from its plan and served by nginx.
func TestRealDocker(t *testing.T) {
	dockerWorks(t)
	s := newServer(t)
	s.Projects.DatabasesDir = t.TempDir()
	runner := s.Projects.Runner
	runner.Docker = &docker.Driver{CLI: &docker.CLI{}}
	runner.StartWait, runner.SettleWait = 3*time.Minute, time.Second
	t.Cleanup(runner.Shutdown)
	s.Stats = &stats.Service{Containers: stats.DockerSamples(runner.Docker)}
	local := s.Handler(Local)
	token := owner(t, local)

	created := do(t, local, "POST", "/databases", `{"engine":"redis","name":"Real Cache"}`, token).body
	svc := created["services"].([]any)[0].(map[string]any)
	id := svc["id"].(string)
	t.Cleanup(func() {
		_ = exec.Command("docker", "rm", "--force", docker.ContainerName(id)).Run()
		_ = exec.Command("docker", "volume", "rm", "--force", docker.VolumeName(id)).Run()
	})
	state, latest := waitDeployed(t, local, token, created["id"].(string), 5*time.Minute)
	if state != "running" {
		t.Fatal(state, latest, do(t, local, "GET", "/services/"+id+"/logs?limit=200", "", token).body)
	}
	if latest["status"] != "running" {
		t.Fatal("status", latest["status"])
	}
	password := do(t, local, "GET", "/services/"+id+"/env", "", token).list[0].(map[string]any)["value"].(string)
	conn, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%v", svc["port"]), 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	fmt.Fprintf(conn, "AUTH %s\r\nPING\r\n", password)
	reader := bufio.NewReader(conn)
	auth, _ := reader.ReadString('\n')
	pong, _ := reader.ReadString('\n')
	conn.Close()
	if auth != "+OK\r\n" || pong != "+PONG\r\n" {
		t.Fatalf("%q %q", auth, pong)
	}
	if out, _ := exec.Command("docker", "volume", "ls", "--quiet", "--filter", "name="+docker.VolumeName(id)).Output(); !strings.Contains(string(out), id) {
		t.Fatal("no data volume")
	}
	// Its CPU and memory come from Docker.
	st := do(t, local, "GET", "/services/"+id+"/stats", "", token).body
	if st["running"] != true || st["memory"] == nil || st["memory"].(float64) <= 0 || st["cpu"] == nil || st["startedAt"] == nil || st["pid"] != nil {
		t.Fatalf("stats %v", st)
	}

	// A static site, its Dockerfile made from the plan.
	site := t.TempDir()
	_ = os.MkdirAll(filepath.Join(site, "public"), 0o755)
	_ = os.WriteFile(filepath.Join(site, "public", "index.html"), []byte("hello from docker"), 0o644)
	plan := `{"detector":"static","confidence":1,"install":[],"build":[],"workdir":".","ports":[],"env":[],"notes":[],"staticOutput":"public"}`
	body := fmt.Sprintf(`{"name":"Site","path":%q,"plan":%s,"deploy":false}`, site, plan)
	project := do(t, local, "POST", "/projects", body, token).body
	siteSvc := project["services"].([]any)[0].(map[string]any)
	siteID := siteSvc["id"].(string)
	t.Cleanup(func() {
		_ = exec.Command("docker", "rm", "--force", docker.ContainerName(siteID)).Run()
		out, _ := exec.Command("docker", "images", "--quiet", "--filter", "label=selfhost.service="+siteID).Output()
		for _, image := range strings.Fields(string(out)) {
			_ = exec.Command("docker", "rmi", "--force", image).Run()
		}
	})
	if c := do(t, local, "PATCH", "/services/"+siteID, `{"driver":"docker","limits":{"cpus":0.5,"memoryMb":64}}`, token); c.status != 200 {
		t.Fatal(c)
	}
	do(t, local, "POST", "/services/"+siteID+"/deploy", "", token)
	if state, latest := waitDeployed(t, local, token, project["id"].(string), 5*time.Minute); state != "running" {
		t.Fatal(state, latest, do(t, local, "GET", "/services/"+siteID+"/logs?limit=200", "", token).body)
	}
	res, err := http.Get(fmt.Sprintf("http://127.0.0.1:%v/", siteSvc["port"]))
	if err != nil {
		t.Fatal(err)
	}
	page, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if string(page) != "hello from docker" {
		t.Fatal(string(page))
	}
	if out, _ := exec.Command("docker", "inspect", "--format", "{{.HostConfig.Memory}}", docker.ContainerName(siteID)).Output(); strings.TrimSpace(string(out)) != "67108864" {
		t.Fatal("memory limit", string(out))
	}

	// Removing them: containers and images go; the database's data only when asked.
	for _, p := range []string{created["id"].(string), project["id"].(string)} {
		if c := do(t, local, "DELETE", "/projects/"+p, `{"deleteData":true}`, token); c.status != 200 {
			t.Fatal(c)
		}
	}
	for _, name := range []string{docker.ContainerName(id), docker.ContainerName(siteID)} {
		if exec.Command("docker", "inspect", name).Run() == nil {
			t.Fatal(name, "is still there")
		}
	}
	if out, _ := exec.Command("docker", "volume", "ls", "--quiet", "--filter", "name="+docker.VolumeName(id)).Output(); strings.TrimSpace(string(out)) != "" {
		t.Fatal("data volume kept")
	}
}
