// Command selfhost is the Go engine (ADR-0060): one executable holding the engine, the
// supervisor, the static file server and the command line, as the Bun-compiled one does
// (ADR-0059).
package main

import (
	"errors"
	"fmt"
	"os"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/cli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/engine"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

// version is set at build time: -ldflags "-X main.version=1.2.0".
var version = "0.0.0-dev"

func main() {
	args := os.Args[1:]
	command := ""
	if len(args) > 0 {
		command = args[0]
	}
	self, err := os.Executable()
	if err != nil {
		self = os.Args[0]
	}
	switch command {
	case "serve":
		if err := engine.Serve(version, []string{self}); err != nil {
			if errors.Is(err, engine.ErrAlreadyRunning) {
				fmt.Println(err)
				return
			}
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	case "supervisor":
		if err := engine.RunSupervisor(version); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	case "static-server":
		root := ""
		if len(args) > 1 {
			root = args[1]
		}
		os.Exit(native.RunStaticServer(root))
	default:
		os.Exit(cli.Run(args, version))
	}
}
