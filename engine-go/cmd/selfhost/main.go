// Command selfhost is the Go engine (ADR-0060): one executable holding the engine, the
// supervisor, the static file server and the command line, as the Bun-compiled one does
// (ADR-0059).
package main

import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"runtime"
	"slices"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/cli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/engine"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/install"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
)

// Set at build time: -ldflags "-X main.version=1.2.0 -X main.releaseKey=<public key>". The
// release key's public half (SPKI PEM with \n for its line breaks, or the base64 of its DER)
// lets `selfhost update` check releases (ADR-0059); without it the build can't update itself.
var (
	version    = "0.0.0-dev"
	releaseKey = ""
)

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
	case "start", "stop", "install", "uninstall", "update":
		if err := manage(command, args[1:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	case "":
		if runtime.GOOS == "windows" && !install.SamePath(self, install.ThisLayout().Exe) {
			// Double-clicked after downloading: install, and keep the window open to read it.
			code := 0
			if err := install.Install(version, os.Stdout); err != nil {
				fmt.Fprintln(os.Stderr, err)
				code = 1
			}
			fmt.Println("\nPress Enter to close this window.")
			_, _ = bufio.NewReader(os.Stdin).ReadString('\n')
			os.Exit(code)
		}
		os.Exit(cli.Run(args, version))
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

// manage runs the commands that install, start, stop and update the engine.
func manage(command string, rest []string) error {
	switch command {
	case "install":
		return install.Install(version, os.Stdout)
	case "uninstall":
		return install.Uninstall(os.Stdout)
	case "update":
		_, err := install.Update(version, releaseKey, slices.Contains(rest, "--check"), os.Stdout)
		return err
	case "stop":
		stopped, err := install.Stop("", 0)
		if err != nil {
			return err
		}
		if stopped {
			fmt.Println("Stopped.")
		} else {
			fmt.Println("The engine isn't running.")
		}
		return nil
	default: // start
		layout := install.ThisLayout()
		// The installed copy when there is one, so the login start and this agree.
		program := install.Self()
		if _, err := os.Stat(layout.Exe); err == nil {
			program = layout.Exe
		}
		started, err := install.Start(program, layout.LogFile, "", 0)
		if err != nil {
			return err
		}
		if started {
			fmt.Println("The engine is running.")
		} else {
			fmt.Println("The engine was already running.")
		}
		return nil
	}
}
