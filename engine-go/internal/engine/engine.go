// Package engine is `selfhost serve`: the engine process (03-daemon).
package engine

import (
	"context"
	"errors"
	"fmt"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/backups"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/docker"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/domains"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/remote"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/runtimes"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tunnels"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/api"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/auth"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/automation"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/db"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/events"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/gitcli"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/jobs"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/keychain"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/native"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/onboarding"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/platform"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/projects"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/secretbox"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/stats"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/supervisor"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/team"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/toolchain"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/tools"
	"github.com/DevRoots-Studio/SelfHost-Helper/engine-go/internal/workbench"
)

// LockFile holds the pid of the engine serving a data folder.
const LockFile = "daemon.lock"

// ErrAlreadyRunning: another engine serves this data folder or pipe. Not a failure: the engine
// that's wanted is running, so the process exits 0 and login agents don't restart it in a loop.
var ErrAlreadyRunning = errors.New("already running")

// Listen is where the engine listens: the per-user pipe (local), or 127.0.0.1:<port> for
// development (network).
type Listen struct {
	Pipe string
	TCP  int
}

// ParseListen reads SELFHOST_LISTEN: "pipe" (default), "pipe:<path>" or "tcp:<port>".
func ParseListen(value string) (Listen, error) {
	switch {
	case value == "" || value == "pipe":
		return Listen{Pipe: platform.EnginePipe()}, nil
	case strings.HasPrefix(value, "pipe:"):
		return Listen{Pipe: strings.TrimPrefix(value, "pipe:")}, nil
	case strings.HasPrefix(value, "tcp:"):
		port, err := strconv.Atoi(strings.TrimPrefix(value, "tcp:"))
		if err != nil || port < 0 || port > 65535 {
			return Listen{}, fmt.Errorf("invalid SELFHOST_LISTEN port: %q", value)
		}
		return Listen{TCP: port}, nil
	}
	return Listen{}, fmt.Errorf(`invalid SELFHOST_LISTEN value: %q (expected "pipe", "pipe:<path>" or "tcp:<port>")`, value)
}

// lockDataDir allows one engine per data folder; a lock left by a crashed engine is taken over.
func lockDataDir(dir string) (func(), error) {
	file := filepath.Join(dir, LockFile)
	if err := platform.EnsurePrivateDir(dir); err != nil {
		return nil, err
	}
	me := strconv.Itoa(os.Getpid())
	for attempt := 0; attempt < 2; attempt++ {
		f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
		if err == nil {
			_, _ = f.WriteString(me)
			_ = f.Close()
			return func() {
				if holder, _ := os.ReadFile(file); strings.TrimSpace(string(holder)) == me {
					_ = os.Remove(file)
				}
			}, nil
		}
		if !errors.Is(err, fs.ErrExist) {
			return nil, err
		}
		raw, _ := os.ReadFile(file)
		if pid, err := strconv.Atoi(strings.TrimSpace(string(raw))); err == nil && pid > 0 && pid != os.Getpid() && supervisor.Alive(pid) {
			return nil, fmt.Errorf("%w: another SelfHost Helper engine (pid %d) is already using %s", ErrAlreadyRunning, pid, dir)
		}
		_ = os.Remove(file) // stale: its owner is gone
	}
	return nil, fmt.Errorf("could not lock %s", dir)
}

func parsePorts(value string) projects.PortRange {
	first, last, ok := strings.Cut(value, "-")
	a, err1 := strconv.Atoi(first)
	b, err2 := strconv.Atoi(last)
	if !ok || err1 != nil || err2 != nil || a < 1024 || b > 65535 || a > b {
		return projects.DefaultPorts
	}
	return projects.PortRange{First: a, Last: b}
}

// Serve runs the engine until it's asked to stop. self is how to run this executable again
// (for the supervisor and static sites).
func Serve(version string, self []string) error {
	logger := log.New(os.Stdout, "", log.LstdFlags)
	say := func(s string) { logger.Println(s) }

	listen, err := ParseListen(platform.Env("SELFHOST_LISTEN"))
	if err != nil {
		return err
	}
	fixedRemote, err := remote.ParseListen(platform.Env("SELFHOST_REMOTE_LISTEN"))
	if err != nil {
		return err
	}
	if url := platform.Env("SELFHOST_DATABASE_URL"); url != "" {
		return errors.New("this engine keeps its data in SQLite; SELFHOST_DATABASE_URL (Postgres) comes in a later milestone")
	}
	dataDir := platform.DataDir()
	release, err := lockDataDir(dataDir)
	if err != nil {
		return err
	}
	defer release()
	if listen.Pipe != "" && platform.IsListening(listen.Pipe) {
		return fmt.Errorf("%w: something already serves %s", ErrAlreadyRunning, listen.Pipe)
	}

	database, err := db.Open(filepath.Join(dataDir, "db.sqlite"))
	if err != nil {
		return err
	}
	defer database.Close()

	secretEnv := platform.Env("SELFHOST_SECRET_KEY")
	// The OS keychain where there is one (SELFHOST_SECRET_STORE=file opts out), else a file.
	var kc secretbox.Keychain
	if secretEnv == "" && platform.Env("SELFHOST_SECRET_STORE") != "file" {
		if k := keychain.System(); k != nil {
			kc = k
		}
	}
	// The keychain can wait for someone to unlock it; say so rather than seem stuck.
	slow := time.AfterFunc(5*time.Second, func() { say("Waiting for the OS keychain to give the secrets key...") })
	key, err := secretbox.Load(dataDir, secretEnv, kc, keychain.KernelKey, func() (bool, error) {
		n, err := db.CountSecrets(context.Background(), database)
		return n > 0, err
	})
	slow.Stop()
	if err != nil {
		return err
	}
	box, err := secretbox.New(key.Key)
	if err != nil {
		return err
	}

	authService := auth.New(database, dataDir, say)
	if err := authService.Init(context.Background()); err != nil {
		return err
	}

	logsDir := filepath.Join(dataDir, "logs")
	var runner *projects.Runner
	link := supervisor.NewLink(supervisor.Launch{
		PipePath: platform.SupervisorPipe(),
		Command:  self[0],
		Args:     append(append([]string{}, self[1:]...), "supervisor"),
	}, func(state supervisor.State) {
		if runner != nil {
			go runner.OnProcessState(authService.WorkspaceID, state)
		}
	})
	defer link.Close()
	bus := events.NewBus()
	toolchainService := &toolchain.Service{DataDir: dataDir, Log: say}
	// The examples of the first-run guide go in the engine computer's home folder.
	home, err := os.UserHomeDir()
	if err != nil {
		home = dataDir
	}
	runner = &projects.Runner{
		Events: bus,
		DB:     database,
		Driver: &native.Driver{Supervisor: link, BaseEnv: native.BaseEnv(), Self: self,
			// Managed runtimes (10-toolchain), in the same folders as the TypeScript engine.
			Runtimes: runtimes.Providers{"node": &runtimes.Node{DataDir: dataDir, Mirror: platform.Env("SELFHOST_NODE_MIRROR"),
				System: func() string { return tools.Find("node") }, BaseEnv: native.BaseEnv},
				"python": &runtimes.Python{DataDir: dataDir, UVMirror: platform.Env("SELFHOST_UV_MIRROR"), BaseEnv: native.BaseEnv},
				"go":     &runtimes.Golang{DataDir: dataDir, Mirror: platform.Env("SELFHOST_GO_MIRROR"), BaseEnv: native.BaseEnv},
				"java": &runtimes.Java{DataDir: dataDir, API: platform.Env("SELFHOST_JAVA_API"),
					MavenMirror: platform.Env("SELFHOST_MAVEN_MIRROR"), GradleMirror: platform.Env("SELFHOST_GRADLE_MIRROR")},
				"dotnet": &runtimes.Dotnet{DataDir: dataDir, Metadata: platform.Env("SELFHOST_DOTNET_METADATA")},
				"ruby":   &runtimes.Ruby{DataDir: dataDir, Mirror: platform.Env("SELFHOST_RUBY_MIRROR"), BaseEnv: native.BaseEnv},
				"php": &runtimes.PHP{DataDir: dataDir, StaticDist: platform.Env("SELFHOST_PHP_MIRROR"),
					WindowsDist: platform.Env("SELFHOST_PHP_WINDOWS_MIRROR"), BaseEnv: native.BaseEnv},
				"rust": &runtimes.Rust{DataDir: dataDir, Dist: platform.Env("SELFHOST_RUSTUP_DIST"), BaseEnv: native.BaseEnv}}},
		Secrets:    box,
		LogsDir:    logsDir,
		StartWait:  60 * time.Second,
		SettleWait: 3 * time.Second,
	}
	// Apps in containers (ADR-0012), through the docker command, also outside a reduced PATH.
	runner.Docker = &docker.Driver{CLI: &docker.CLI{Binary: dockerBinary(), Env: func() []string { return envList(native.BaseEnv()) }}}
	runner.DockerProblem = func(ctx context.Context) string { return toolchainService.CurrentDriverProblem(ctx, "docker") }
	defer runner.Shutdown()
	service := &projects.Service{DatabasesDir: filepath.Join(dataDir, "databases"), DB: database, Runner: runner, Secrets: box, Ports: parsePorts(platform.Env("SELFHOST_APP_PORTS")), Events: bus}
	// CPU and memory of the apps (ADR-0030), recorded while they run (ADR-0050).
	statsService := &stats.Service{
		States:   runner.Driver.Statuses,
		Recorder: &stats.Recorder{DB: database, Log: say},
		Log:      say,
		// Native apps the supervisor runs; every Docker app (its container sample says if it's up).
		Running: func() []stats.Running {
			drivers, err := db.ServiceDrivers(context.Background(), database)
			if err != nil {
				return nil
			}
			states := runner.Driver.Statuses()
			var out []stats.Running
			for id, driver := range drivers {
				st, ok := states[id]
				if driver != "native" || (ok && (st.State == "running" || st.State == "starting")) {
					out = append(out, stats.Running{ID: id, WorkspaceID: authService.WorkspaceID, Driver: driver})
				}
			}
			return out
		},
		Containers: stats.DockerSamples(runner.Docker),
	}
	// The app console: commands in an app's folder, stopped with the engine.
	terminal := &projects.Terminal{Projects: service, BaseEnv: native.BaseEnv}
	defer terminal.Shutdown()
	git := gitcli.System(func() []string { return envList(native.BaseEnv()) })
	bench := &workbench.Service{DB: database, Ripgrep: ripgrep(dataDir)}
	// Durable background work (ADR-0023), on the same table as the TypeScript engine.
	queue := &jobs.Queue{DB: database, Events: bus, Log: say}
	// Deployments are durable jobs: one interrupted by a stop starts over when the engine is back.
	runner.Jobs = queue
	runner.RegisterJobs()
	// Push-to-deploy (ADR-0034) and scheduled redeploys (ADR-0048).
	automations := &automation.Service{DB: database, Runner: runner, Secrets: box, Events: bus,
		Remote: &automation.Remote{Git: git}, Jobs: queue, Log: say}
	// Apps' domains with automatic HTTPS, through a managed Caddy (ADR-0025, ADR-0052).
	caddy := &domains.Caddy{DataDir: dataDir, Executable: func(ctx context.Context) (string, error) {
		ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
		defer cancel()
		return domains.Install{Dir: filepath.Join(dataDir, "tools", "caddy"), Mirror: platform.Env("SELFHOST_CADDY_MIRROR"),
			Log: func(line string) { say("Caddy: " + line) }}.Run(ctx)
	}}
	domainService := &domains.Service{DB: database, Caddy: caddy, DataDir: dataDir}
	// Public addresses through Cloudflare's tunnels.
	tunnelService := &tunnels.Service{DB: database, Secrets: box, Events: bus, Log: say, Cloudflared: &tunnels.Cloudflared{DataDir: dataDir}}
	service.Removed = func(ctx context.Context, ids []string) {
		statsService.Forget(ctx, ids)
		terminal.Forget(ids)
		automations.Forget(ids)
		tunnelService.Forget(ids)
		if err := domainService.Forget(ctx, ids); err != nil {
			say("Couldn't drop removed apps' domains: " + err.Error())
		}
	}

	stop := make(chan struct{})
	var once sync.Once
	shutdown := func() { once.Do(func() { close(stop) }) }
	backupService := &backups.Service{DB: database, Secrets: box, Runner: runner, DataDir: dataDir, EngineVersion: version,
		TimeZone: automations.TimeZone, Restart: shutdown, Log: say}
	server := &api.Server{
		Version:    version,
		Auth:       authService,
		Projects:   service,
		Events:     bus,
		Team:       &team.Service{DB: database, Auth: authService, Events: bus},
		Toolchain:  toolchainService,
		Stats:      statsService,
		Terminal:   terminal,
		Automation: automations,
		Workbench:  bench,
		Git:        &workbench.Git{Service: bench, Git: git},
		Backups:    backupService,
		Domains:    domainService,
		Tunnels:    tunnelService,
		Onboarding: &onboarding.Service{DB: database, Projects: service, Home: home, Git: git},
		LogsDir:    runner.LogDir,
		Shutdown:   shutdown,
		Log:        say,
	}

	var listener net.Listener
	transport := api.Local
	if listen.Pipe != "" {
		listener, err = platform.Listen(listen.Pipe)
	} else {
		listener, err = net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(listen.TCP)))
		transport = api.Network
	}
	if err != nil {
		return err
	}
	httpServer := &http.Server{Handler: server.Handler(transport), ReadHeaderTimeout: 30 * time.Second}
	served := make(chan error, 1)
	go func() { served <- httpServer.Serve(listener) }()
	say(fmt.Sprintf("SelfHost Helper engine %s (Go) listening on %s", version, listener.Addr()))
	say("Data: " + dataDir + " (secrets key: " + key.Source + ")")

	// Remote access (ADR-0010), after the local listener: the same API over HTTPS, never "local".
	remoteService := &remote.Service{DB: database, DataDir: dataDir, Fixed: fixedRemote, Handler: server.Handler(api.Network), Log: say}
	server.Remote = remoteService
	if err := remoteService.Resume(context.Background()); err != nil {
		say("Starting remote access failed: " + err.Error())
	}
	defer remoteService.Shutdown()

	go func() {
		if err := runner.Reconcile(authService.WorkspaceID); err != nil {
			say("Reconciling apps failed: " + err.Error())
		}
	}()

	if err := automations.Start(context.Background(), authService.WorkspaceID); err != nil {
		say("Starting automatic deployments failed: " + err.Error())
	}
	if err := queue.Start(context.Background()); err != nil {
		say("Starting background jobs failed: " + err.Error())
	}
	backupService.Schedule(context.Background())
	go func() {
		if err := domainService.Apply(context.Background()); err != nil {
			say("Couldn't start Caddy: " + err.Error())
		}
	}()
	defer caddy.Shutdown()
	if err := tunnelService.Resume(context.Background(), authService.WorkspaceID); err != nil {
		say("Starting tunnels failed: " + err.Error())
	}
	defer tunnelService.Shutdown()
	defer func() {
		backupService.Stop()
		automations.Stop()
		queue.Stop(5 * time.Second)
	}()

	// The host's tools, checked in the background (never delays starting).
	toolsCtx, stopTools := context.WithCancel(context.Background())
	defer stopTools()
	toolchainService.Start(toolsCtx)
	statsDone := make(chan struct{})
	go func() {
		defer close(statsDone)
		statsService.Run(toolsCtx)
	}()
	// The minutes of stats under way are written before the database closes.
	defer func() {
		stopTools()
		<-statsDone
	}()

	// Log retention (ADR-0028): a first sweep soon after starting, then every 10 minutes.
	go func() {
		timer := time.NewTimer(30 * time.Second)
		defer timer.Stop()
		for {
			select {
			case <-stop:
				return
			case <-timer.C:
				if n := service.SweepLogs(context.Background(), time.Now()); n > 0 {
					say(fmt.Sprintf("Removed %d old log segment(s)", n))
				}
				timer.Reset(10 * time.Minute)
			}
		}
	}()

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	select {
	case <-stop:
		say("Stopping: asked to")
	case sig := <-signals:
		say("Stopping: " + sig.String())
	case err := <-served:
		return err
	}
	// Apps keep running under the supervisor (ADR-0013).
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
	return nil
}

// RunSupervisor is `selfhost supervisor`, started by the engine.
func RunSupervisor(version string) error {
	pipe := platform.Env("SELFHOST_SUPERVISOR_PIPE")
	if pipe == "" {
		if os.PathSeparator == '\\' {
			return errors.New("the supervisor is started by the engine, which passes its pipe in SELFHOST_SUPERVISOR_PIPE")
		}
		pipe = platform.SupervisorPipe()
	}
	srv, err := supervisor.Listen(pipe, version)
	if err != nil {
		return err
	}
	fmt.Printf("selfhost-supervisor %s listening on %s\n", version, pipe)
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	<-signals
	// Being stopped on purpose takes the apps down gracefully too.
	srv.Close(true, 10*time.Second)
	return nil
}

// envList turns an environment map into KEY=value entries.
func envList(env map[string]string) []string {
	out := make([]string, 0, len(env))
	for k, v := range env {
		out = append(out, k+"="+v)
	}
	return out
}

// ripgrep is the search's ripgrep: the one the TypeScript engine downloaded into the data folder
// (10-toolchain "managed downloads"), else the computer's own; "" when there's neither.
func ripgrep(dataDir string) func() string {
	return func() string {
		name := "rg"
		if runtime.GOOS == "windows" {
			name = "rg.exe"
		}
		dir := filepath.Join(dataDir, "tools", "ripgrep", "15.2.0")
		if _, err := os.Stat(filepath.Join(dir, ".selfhost-installed")); err == nil {
			if _, err := os.Stat(filepath.Join(dir, name)); err == nil {
				return filepath.Join(dir, name)
			}
		}
		return tools.Find("rg")
	}
}

// dockerBinary is docker where it was found ("docker" until it is).
func dockerBinary() string {
	if found := tools.Find("docker"); found != "" {
		return found
	}
	return "docker"
}
