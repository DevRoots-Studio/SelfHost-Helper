# 08 — Execution & supervision

## Driver interface (ADR-0012)

```ts
interface Driver {
  id: "native" | "docker" | "kubernetes";
  requires: CapabilityRequirement[];                 // ADR-0015
  prepare(ctx, plan): Promise<PreparedArtifact>;     // runtime, deps, image build
  start(ctx, artifact): Promise<RunHandle>;
  stop(ctx, handle, opts: { graceMs: number }): Promise<void>;
  restart(ctx, handle): Promise<RunHandle>;
  status(ctx, handle): Promise<RuntimeStatus>;
  logs(ctx, handle, cursor): AsyncIterable<LogChunk>;
  stats(ctx, handle): AsyncIterable<ResourceSample>; // cpu, mem, io, net, process tree
  exec(ctx, handle, cmd, pty?): Promise<ExecSession>; // terminal attach
  reconcile(ctx): Promise<RunHandle[]>;              // discover what is actually running
}
```

A **conformance suite** in `plugin-sdk/testing` runs the same scenarios against every driver (start, crash → restart,
stop with grace, logs continuity, stats, exec, reconcile after daemon restart).

## Native driver + supervisor (ADR-0013)

```mermaid
sequenceDiagram
    participant D as Daemon
    participant S as selfhost-supervisor
    participant A as App process
    D->>S: hello(protocolVersion)
    S-->>D: state(snapshot of all managed processes)
    D->>D: reconcile with DB
    D->>S: start(spec: cmd, args, cwd, env, limits, restartPolicy, logPath)
    S->>A: spawn (Job Object / process group / cgroup)
    A-->>S: stdout/stderr
    S->>S: append to log segments
    S-->>D: event(started, pid)
    Note over D: daemon restarts for an update
    A-->>S: keeps running, logs keep being written
    D->>S: hello
    S-->>D: state (A still running)
```

### Supervisor responsibilities

- Spawn with argument arrays (no shell unless the plan explicitly needs one and the user approved it).
- **Process grouping per OS:**
  - Windows: Job Object per service (kill-on-close disabled so the supervisor can restart without killing, but the
    whole tree is killable as a unit); CPU/memory accounting via the job (no limits applied — ADR-0030) — evolved from v0's `job.cpp`.
  - Linux: new process group + cgroup v2 (systemd-run --user scope when available) for accurate accounting (limits are container-only, ADR-0030); fallback to
    process group + `/proc` tree walk.
  - macOS: process group; resource accounting via `proc_pid_rusage`/`ps` tree walk.
- Restart policy: `never | on-failure | always`, exponential backoff, crash-loop detection → `crashed` state + alert.
- Graceful stop: SIGTERM / CTRL_BREAK (Windows) → wait grace period → kill tree.
- Log writing: per-service rotated segment files (see [12](12-observability.md)); stdin via pty or pipe.
- Persist its own state file so even a supervisor crash can re-adopt children (by group/job identity) on restart.

### Runtime resolution

The native driver resolves a plan's runtime through the **runtimes** module: managed runtime (downloaded to
`<dataDir>/runtimes/<name>/<version>`) or system runtime. PATH for the app is constructed explicitly (managed runtime
bin dirs first) — never by mutating the user's global PATH.

## Docker driver

- Talks to Docker Engine API (also Podman's compatible socket).
- If the source has a Dockerfile/Compose file, use it; otherwise **generate a Dockerfile** from the plan (per-detector
  templates: multi-stage, non-root user, cache-friendly).
- One Docker network per project; services reach each other by service name.
- Volumes for declared data paths; backups snapshot volumes.
- Labels (`selfhost-helper.service=<id>`) make reconcile trivial.

## Kubernetes driver

- Uses a selected kubeconfig context + namespace (per workspace or per project).
- Builds an image (local Docker/buildkit) and pushes to a configured registry, or uses an `image` source directly.
- Generates Deployment + Service (+ Ingress when exposed via domain) manifests; applies with server-side apply and
  ownership labels; status/logs/exec via the API.
- "Advanced": extra manifests / Kustomize overlay per service.

## Choosing a driver

The daemon suggests: native on desktops without Docker; Docker on servers with Docker; Kubernetes only when explicitly
configured. Users can switch per service; switching redeploys.
