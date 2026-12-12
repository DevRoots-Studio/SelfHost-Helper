package native

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
)

// Runtime is the language runtime a plan runs with, and how its steps resolve to programs.
type Runtime struct {
	Name, Version, Source string
	PathDirs              []string
	// Env is added to the app's environment (e.g. a Python app's virtual environment).
	Env     map[string]string
	resolve func(contract.Step) (string, []string, error)
}

// NewRuntime is a runtime whose steps resolve through resolve.
func NewRuntime(name, version, source string, pathDirs []string, resolve func(contract.Step) (string, []string, error)) *Runtime {
	return &Runtime{Name: name, Version: version, Source: source, PathDirs: pathDirs, resolve: resolve}
}

// RuntimeOptions are what finding a runtime may need: the plan's package manager and folder,
// and where to say what's happening.
type RuntimeOptions struct {
	PackageManager string
	Workdir        string
	Log            func(string)
}

// RuntimeProvider finds or installs the runtime a plan asks for (10-toolchain).
type RuntimeProvider interface {
	Ensure(ctx context.Context, spec *contract.PlanRuntime, opts RuntimeOptions) (*Runtime, error)
}

func (r *Runtime) Resolve(s contract.Step) (string, []string, error) {
	if r.resolve == nil {
		return s.Command, s.Args, nil
	}
	return r.resolve(s)
}

func fileExists(p string) bool {
	info, err := os.Stat(p)
	return err == nil && !info.IsDir()
}

// npmCli finds npm's script next to a Node installation, so npm runs with that Node.
func npmCli(nodeDir, script string) string {
	candidates := []string{
		filepath.Join(nodeDir, "node_modules", "npm", "bin", script),
		filepath.Join(nodeDir, "..", "lib", "node_modules", "npm", "bin", script),
	}
	for _, c := range candidates {
		if fileExists(c) {
			return c
		}
	}
	return ""
}

// EnsureRuntime finds the plan's runtime. This milestone uses the Node on this computer;
// downloading and verifying managed runtimes (as the TypeScript engine does) comes later
// (ADR-0060), so a different version than the app asks for is reported, not installed.
func EnsureRuntime(spec *contract.PlanRuntime, log func(string)) (*Runtime, error) {
	if spec == nil {
		return &Runtime{}, nil
	}
	if spec.Name != "node" {
		return nil, fmt.Errorf("the %s runtime isn't supported by this engine yet", spec.Name)
	}
	node, err := exec.LookPath("node")
	if err != nil {
		return nil, errors.New("Node.js isn't installed on this computer. Install Node " + spec.Version + " and deploy again")
	}
	node, _ = filepath.Abs(node)
	out, err := exec.Command(node, "--version").Output()
	if err != nil {
		return nil, fmt.Errorf("couldn't run %s: %w", node, err)
	}
	version := strings.TrimPrefix(strings.TrimSpace(string(out)), "v")
	wanted := spec.Version
	if !strings.HasPrefix(version+".", wanted+".") && version != wanted && (spec.Flexible == nil || !*spec.Flexible) {
		log(fmt.Sprintf("The app asks for Node %s; this computer has %s, which is used instead", wanted, version))
	}
	dir := filepath.Dir(node)
	resolve := func(s contract.Step) (string, []string, error) {
		args := append([]string{}, s.Args...)
		switch s.Command {
		case "node":
			return node, args, nil
		case "npm", "npx":
			if cli := npmCli(dir, s.Command+"-cli.js"); cli != "" {
				return node, append([]string{cli}, args...), nil
			}
			return lookPath(s.Command, args)
		case "pnpm", "yarn":
			return lookPath(s.Command, args)
		case "bun":
			return "", nil, errors.New("Bun isn't supported yet. Switch the app to npm or pnpm to run it here")
		default:
			return s.Command, args, nil
		}
	}
	return &Runtime{Name: "node", Version: version, Source: "system", PathDirs: []string{dir}, resolve: resolve}, nil
}

func lookPath(name string, args []string) (string, []string, error) {
	path, err := exec.LookPath(name)
	if err != nil {
		hint := ""
		if runtime.GOOS == "windows" {
			hint = " (or run it once in a terminal to install it)"
		}
		return "", nil, fmt.Errorf("%s isn't installed on this computer%s", name, hint)
	}
	return path, args, nil
}
