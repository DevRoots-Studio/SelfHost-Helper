package api

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
)

// The test binary stands in for commands typed into the console: `<exe> -test.run=^TestConsoleHelper$ -- <mode>`.
func TestConsoleHelper(t *testing.T) {
	args := os.Args
	for i, a := range args {
		if a == "--" && i+1 < len(args) {
			switch args[i+1] {
			case "ask":
				fmt.Print("name? ")
				line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
				fmt.Println("hello " + strings.TrimSpace(line))
			case "sleep":
				time.Sleep(time.Minute)
			}
			os.Exit(0)
		}
	}
}

func helper(mode string) string {
	self, _ := os.Executable()
	return fmt.Sprintf(`"%s" -test.run=^TestConsoleHelper$ -- %s`, self, mode)
}

func TestConsoleRunsCommandsInTheApp(t *testing.T) {
	s := newServer(t)
	s.Terminal = &projects.Terminal{Projects: s.Projects, BaseEnv: native.BaseEnv}
	t.Cleanup(s.Terminal.Shutdown)
	local, h := s.Handler(Local), s.Handler(Network)
	token := owner(t, local)
	site := t.TempDir()
	_ = os.WriteFile(filepath.Join(site, "index.html"), []byte("hi"), 0o644)
	plan, _ := json.Marshal(do(t, h, "POST", "/projects/detect", `{"path":`+quote(site)+`}`, token).body["plan"])
	created := do(t, h, "POST", "/projects", `{"name":"Site","path":`+quote(site)+`,"plan":`+string(plan)+`,"deploy":false,
		"env":[{"key":"TOKEN","value":"hunter22","secret":true}]}`, token)
	id := created.body["services"].([]any)[0].(map[string]any)["id"].(string)

	wait := func(sessionID, want string) []string {
		t.Helper()
		deadline := time.Now().Add(20 * time.Second)
		for {
			feed := do(t, h, "GET", "/services/"+id+"/terminal?cursor=0", "", token)
			var texts []string
			for _, l := range feed.body["lines"].([]any) {
				line := l.(map[string]any)
				if line["sessionId"] == sessionID {
					texts = append(texts, line["stream"].(string)+": "+line["text"].(string))
				}
			}
			for _, s := range feed.body["sessions"].([]any) {
				if s.(map[string]any)["id"] == sessionID && s.(map[string]any)["state"] == want {
					return texts
				}
			}
			if time.Now().After(deadline) {
				t.Fatalf("never %s: %v %v", want, feed.body["sessions"], texts)
			}
			time.Sleep(50 * time.Millisecond)
		}
	}

	// In the app's folder, with its settings, secrets masked.
	echo := "echo $TOKEN && pwd"
	if runtime.GOOS == "windows" {
		echo = "echo %TOKEN% && cd"
	}
	run := do(t, h, "POST", "/services/"+id+"/terminal", `{"command":`+quote("  "+echo+"  ")+`}`, token)
	if run.status != 200 || run.body["state"] != "running" || run.body["command"] != echo {
		t.Fatal(run)
	}
	lines := wait(run.body["id"].(string), "exited")
	got := strings.Join(lines, "\n")
	if !strings.Contains(got, "stdout: ••••••") || strings.Contains(got, "hunter22") ||
		!strings.Contains(strings.ToLower(got), strings.ToLower(filepath.Base(site))) || !strings.HasSuffix(got, "system: Exited with code 0") {
		t.Fatal(got)
	}

	// A prompt without a new line shows, and typing answers it.
	ask := do(t, h, "POST", "/services/"+id+"/terminal", `{"command":`+quote(helper("ask"))+`}`, token)
	askID := ask.body["id"].(string)
	deadline := time.Now().Add(20 * time.Second)
	for !strings.Contains(fmt.Sprint(do(t, h, "GET", "/services/"+id+"/terminal", "", token).body["lines"]), "name? ") {
		if time.Now().After(deadline) {
			t.Fatal("the prompt never showed")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if typed := do(t, h, "POST", "/terminal/"+askID+"/input", `{"data":"Ada"}`, token); typed.status != 200 {
		t.Fatal(typed)
	}
	if got := strings.Join(wait(askID, "exited"), "\n"); !strings.Contains(got, "stdin: Ada") || !strings.Contains(got, "stdout: hello Ada") {
		t.Fatal(got)
	}

	// Stopping a command stops it.
	sleep := do(t, h, "POST", "/services/"+id+"/terminal", `{"command":`+quote(helper("sleep"))+`}`, token)
	sleepID := sleep.body["id"].(string)
	time.Sleep(300 * time.Millisecond)
	if killed := do(t, h, "POST", "/terminal/"+sleepID+"/kill", "", token); killed.body["state"] != "killed" {
		t.Fatal(killed)
	}
	// "Stopped" is said once the command's tree is gone.
	for deadline := time.Now().Add(20 * time.Second); !strings.Contains(strings.Join(wait(sleepID, "killed"), "\n"), "system: Stopped"); {
		if time.Now().After(deadline) {
			t.Fatal("never stopped")
		}
		time.Sleep(50 * time.Millisecond)
	}
	if gone := do(t, h, "POST", "/terminal/"+sleepID+"/input", `{"data":"x"}`, token); gone.status != 404 {
		t.Fatal(gone)
	}
	if bad := do(t, h, "POST", "/services/"+id+"/terminal", `{"command":"   "}`, token); bad.status != 400 {
		t.Fatal(bad)
	}
	if cleared := do(t, h, "DELETE", "/services/"+id+"/terminal", "", token); cleared.body["cleared"] != float64(3) {
		t.Fatal(cleared)
	}
	if feed := do(t, h, "GET", "/services/"+id+"/terminal", "", token); len(feed.body["sessions"].([]any)) != 0 {
		t.Fatal(feed)
	}
}
