package native

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/contract"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
)

func copyFile(w io.Writer, f *os.File) (int64, error) { return io.Copy(w, f) }

// Apps run here listen on this computer only; tunnels and the proxy reach them locally.
const NativeHost = "127.0.0.1"

// Context is what a deployment hands the driver.
type Context struct {
	ServiceID, DeploymentID string
	SourceRoot              string
	Env                     map[string]string
	RestartPolicy           string
	LogDir                  string
	Log                     func(line, stream string)
}

// Launch is what Prepare hands to Start.
type Launch struct {
	Command    string
	Args       []string
	Cwd        string
	PathDirs   []string
	Env        map[string]string // the runtime's settings
	Production bool
}

// Driver runs apps through the supervisor.
type Driver struct {
	Supervisor *supervisor.Link
	BaseEnv    map[string]string
	// Self runs this executable: `static-server <root>` is added for static sites.
	Self []string
	// Runtimes finds or installs plans' runtimes; nil uses the Node on this computer.
	Runtimes RuntimeProvider
}

// inside resolves a plan-relative folder, refusing anything outside root.
func inside(root, relative string) (string, error) {
	resolved := filepath.Join(root, relative)
	if filepath.IsAbs(relative) {
		resolved = relative
	}
	rel, err := filepath.Rel(root, resolved)
	if err != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		return "", fmt.Errorf("%q is outside the project folder", relative)
	}
	return resolved, nil
}

func show(command string, args []string) string {
	return strings.Join(append([]string{command}, args...), " ")
}

// Prepare installs and builds, and works out how the app starts.
func (d *Driver) Prepare(ctx context.Context, c Context, plan contract.Plan) (*Launch, error) {
	workdir, err := inside(c.SourceRoot, plan.Workdir)
	if err != nil {
		return nil, err
	}
	say := func(l string) { c.Log(l, "system") }
	var rt *Runtime
	if d.Runtimes != nil {
		pm := ""
		if plan.PackageManager != nil {
			pm = *plan.PackageManager
		}
		rt, err = d.Runtimes.Ensure(ctx, plan.Runtime, RuntimeOptions{PackageManager: pm, Workdir: workdir, Log: say})
	} else {
		rt, err = EnsureRuntime(plan.Runtime, say)
	}
	if err != nil {
		return nil, err
	}
	if plan.Runtime != nil {
		c.Log(fmt.Sprintf("Using %s %s (%s)", rt.Name, rt.Version, rt.Source), "system")
	}
	env := WithPath(merge(d.BaseEnv, rt.Env, c.Env), rt.PathDirs)
	for _, phase := range []struct {
		name  string
		steps []contract.Step
	}{{"Installing", plan.Install}, {"Building", plan.Build}} {
		for _, s := range phase.steps {
			c.Log(phase.name+": "+show(s.Command, s.Args), "system")
			command, args, err := rt.Resolve(s)
			if err != nil {
				return nil, err
			}
			cwd := workdir
			if s.Cwd != nil {
				if cwd, err = inside(workdir, *s.Cwd); err != nil {
					return nil, err
				}
			}
			if err := RunStep(ctx, command, args, cwd, env, c.Log); err != nil {
				return nil, err
			}
		}
	}
	launch := &Launch{Cwd: workdir, PathDirs: rt.PathDirs, Env: rt.Env, Production: plan.Runtime != nil && plan.Runtime.Name == "node"}
	switch {
	case plan.Start != nil:
		launch.Command, launch.Args, err = rt.Resolve(*plan.Start)
		if err != nil {
			return nil, err
		}
		if plan.Start.Cwd != nil {
			if launch.Cwd, err = inside(workdir, *plan.Start.Cwd); err != nil {
				return nil, err
			}
		}
	case plan.StaticOutput != nil:
		root, err := inside(workdir, *plan.StaticOutput)
		if err != nil {
			return nil, err
		}
		launch.Command = d.Self[0]
		launch.Args = append(append(append([]string{}, d.Self[1:]...), "static-server"), root)
	default:
		return nil, errors.New("the plan has no start command and no static files to serve")
	}
	return launch, nil
}

// FillPlaceholders fills ${HOST} and ${PORT} into arguments (ADR-0037); nothing else expands.
func FillPlaceholders(args []string, host, port string) ([]string, error) {
	out := make([]string, len(args))
	for i, a := range args {
		if strings.Contains(a, "${PORT}") && port == "" {
			return nil, errors.New("the start command uses ${PORT}, but the app has no port")
		}
		out[i] = strings.ReplaceAll(strings.ReplaceAll(a, "${HOST}", host), "${PORT}", port)
	}
	return out, nil
}

// Start hands the app to the supervisor.
func (d *Driver) Start(c Context, l *Launch) error {
	extra := map[string]string{}
	if l.Production {
		extra["NODE_ENV"] = "production"
	}
	env := WithPath(merge(d.BaseEnv, l.Env, extra, c.Env), l.PathDirs)
	args, err := FillPlaceholders(l.Args, NativeHost, c.Env["PORT"])
	if err != nil {
		return err
	}
	sv, err := d.Supervisor.Get()
	if err != nil {
		return err
	}
	return sv.Start(supervisor.Spec{
		ID: c.ServiceID, Command: l.Command, Args: args, Cwd: l.Cwd, Env: env,
		RestartPolicy: c.RestartPolicy, LogDir: c.LogDir, DeploymentID: c.DeploymentID,
	})
}

// Stop stops a service's app; one that isn't there is already stopped.
func (d *Driver) Stop(serviceID string, grace time.Duration) error {
	sv, err := d.Supervisor.Get()
	if err != nil {
		return err
	}
	err = sv.Stop(serviceID, grace)
	var se *supervisor.Error
	if errors.As(err, &se) && se.Code == "NOT_FOUND" {
		return nil
	}
	return err
}

// StatusOf maps a supervisor state to a runtime status.
func StatusOf(state string) string {
	switch state {
	case "exited":
		return "stopped"
	case "crashed", "starting", "running", "stopping":
		return state
	}
	return "unknown"
}

// Status is one service's app status ("stopped" when the supervisor doesn't know it).
func (d *Driver) Status(serviceID string) (string, error) {
	sv, err := d.Supervisor.Get()
	if err != nil {
		return "", err
	}
	list, err := sv.List()
	if err != nil {
		return "", err
	}
	for _, p := range list {
		if p.ID == serviceID {
			return StatusOf(p.State), nil
		}
	}
	return "stopped", nil
}

// Statuses lists every app's state without starting the supervisor; nil when it isn't running.
func (d *Driver) Statuses() map[string]supervisor.State {
	sv, err := d.Supervisor.Existing()
	if err != nil {
		return nil
	}
	list, err := sv.List()
	if err != nil {
		return nil
	}
	out := map[string]supervisor.State{}
	for _, p := range list {
		out[p.ID] = p
	}
	return out
}

// Workdir is the app's folder: the plan's workdir inside its source.
func Workdir(sourceRoot string, plan *contract.Plan) (string, error) {
	if plan == nil {
		return inside(sourceRoot, "")
	}
	return inside(sourceRoot, plan.Workdir)
}
