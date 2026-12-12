// Package cli is the `selfhost` command line (ADR-0026): it talks to the engine over its local
// pipe, like the TypeScript CLI.
package cli

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/platform"
)

const Help = `selfhost — SelfHost Helper's engine

  selfhost serve                  the engine
  selfhost supervisor             the supervisor, started by the engine
  selfhost static-server <root>   a static site's server, started by the supervisor
  selfhost start | stop           the engine in the background, or stopped
  selfhost install | uninstall    installed for this user, started at login (or removed)
  selfhost update [--check]       the newest release, checked against the release key
  selfhost status [--pipe <p>]    whether the engine runs, and its version
  selfhost pair [--pipe <p>]      the one-time code to claim this engine
  selfhost --version              this program's version`

// Client calls the engine over its pipe.
type Client struct{ http *http.Client }

func NewClient(pipe string) *Client {
	return &Client{http: &http.Client{
		Timeout: 10 * time.Second,
		Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return platform.Dial(ctx, pipe)
		}},
	}}
}

// Get calls a GET procedure and decodes its output; an oRPC error comes back as an error.
func (c *Client) Get(path string, out any) error {
	res, err := c.http.Get("http://local-daemon" + path)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != http.StatusOK {
		var e struct{ Message string }
		_ = json.Unmarshal(body, &e)
		return fmt.Errorf("%s", e.Message)
	}
	return json.Unmarshal(body, out)
}

func unreachable(err error) int {
	fmt.Fprintln(os.Stderr, "The engine isn't running (or can't be reached):", err)
	fmt.Fprintln(os.Stderr, `Start it with "selfhost start", or open the SelfHost Helper app.`)
	return 1
}

// Run runs a CLI command and returns the exit code.
func Run(args []string, version string) int {
	fs := flag.NewFlagSet("selfhost", flag.ContinueOnError)
	pipe := fs.String("pipe", "", "the engine's pipe or socket")
	showVersion := fs.Bool("version", false, "print the version")
	fs.BoolVar(showVersion, "v", false, "print the version")
	help := fs.Bool("help", false, "show help")
	fs.BoolVar(help, "h", false, "show help")
	fs.SetOutput(io.Discard)
	command := ""
	if len(args) > 0 && args[0] != "" && args[0][0] != '-' {
		command, args = args[0], args[1:]
	}
	if err := fs.Parse(args); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	if *showVersion {
		fmt.Println(version)
		return 0
	}
	if *help || command == "" {
		fmt.Println(Help)
		if *help {
			return 0
		}
		return 1
	}
	if *pipe == "" {
		*pipe = platform.EnginePipe()
	}
	client := NewClient(*pipe)
	switch command {
	case "status":
		var hello struct {
			DaemonVersion string `json:"daemonVersion"`
			APIVersion    struct{ Major, Minor int }
			Platform      struct{ Os, Arch string }
		}
		if err := client.Get("/system/hello", &hello); err != nil {
			return unreachable(err)
		}
		fmt.Println("Daemon:   running")
		fmt.Println("Version: ", hello.DaemonVersion)
		fmt.Printf("API:      %d.%d\n", hello.APIVersion.Major, hello.APIVersion.Minor)
		fmt.Printf("Platform: %s/%s\n", hello.Platform.Os, hello.Platform.Arch)
		return 0
	case "pair":
		var setup struct {
			OwnerClaimed bool    `json:"ownerClaimed"`
			SetupCode    *string `json:"setupCode"`
		}
		if err := client.Get("/auth/setup", &setup); err != nil {
			return unreachable(err)
		}
		if setup.SetupCode == nil {
			fmt.Println("This engine already has an owner. Add devices with an invite from the app.")
			return 0
		}
		fmt.Println("Owner setup code:", *setup.SetupCode)
		fmt.Println("Enter it in the SelfHost Helper app to claim this engine. It works once.")
		return 0
	default:
		fmt.Fprintf(os.Stderr, "Unknown command %q. Run \"selfhost --help\".\n", command)
		return 1
	}
}
