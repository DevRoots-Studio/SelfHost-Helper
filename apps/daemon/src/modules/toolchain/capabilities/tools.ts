import type { CapabilityInfo, FixAction } from "@selfhost/contracts";
import { classifyOutput, type ToolRunner } from "../../../core/tools/tool-runner.js";

/** A capability before it is stamped with the time of the check. */
export type Probed = Omit<CapabilityInfo, "checkedAt">;

export interface ProbeContext {
  run: ToolRunner;
  platform: NodeJS.Platform;
}

export interface ToolSpec {
  id: string;
  label: string;
  /** Executable names, tried in order (`python3` before `python`). */
  binaries: readonly string[];
  versionArgs: readonly string[];
  /** Copy downloaded by the daemon, relative to `<dataDir>/tools`; preferred over the system's. */
  managed?: string;
  /** Shown when the tool isn't found. */
  fixes: readonly FixAction[];
  /** Deeper checks once the tool is found: signed in, engine running… (10-toolchain). */
  deep?: (file: string, ctx: ProbeContext) => Promise<Probed[]>;
}

const docs = (url: string): FixAction => ({ kind: "open-docs", url });
const exe = (name: string, platform: NodeJS.Platform) =>
  platform === "win32" ? `${name}.exe` : name;
const firstLine = (text: string) => text.trim().split(/\r?\n/)[0]?.trim() ?? "";

/** `git version 2.47.1.windows.1` → `2.47.1`; the first dotted number in the output. */
export function parseVersion(output: string): string | undefined {
  return /(\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1];
}

async function ghAuth(file: string, { run }: ProbeContext): Promise<Probed[]> {
  const label = "Signed in to GitHub (gh)";
  const result = await run(file, ["auth", "status", "--hostname", "github.com"], {
    timeoutMs: 10_000,
  });
  const text = `${result.stdout}\n${result.stderr}`;
  if (result.exitCode === 0) {
    const account = /account (\S+)/.exec(text)?.[1] ?? /as (\S+)/.exec(text)?.[1];
    return [
      {
        id: "gh.authenticated",
        label,
        state: "available",
        ...(account && { detail: `Signed in as ${account}` }),
        fixes: [],
      },
    ];
  }
  return [
    {
      id: "gh.authenticated",
      label,
      state: "missing",
      detail: "Not signed in to GitHub",
      fixes: [{ kind: "sign-in", provider: "github" }],
    },
  ];
}

async function dockerEngine(file: string, { run }: ProbeContext): Promise<Probed[]> {
  const label = "Docker engine";
  // `version` rather than `info`: Podman's docker command has no `.ServerVersion` in `info`,
  // but both answer `.Server.Version`, and both fail when the engine isn't running.
  const result = await run(file, ["version", "--format", "{{.Server.Version}}"], {
    timeoutMs: 15_000,
  });
  const version = result.stdout.trim();
  if (result.exitCode === 0 && version) {
    return [{ id: "docker.engine", label, state: "available", version, fixes: [] }];
  }
  if (classifyOutput(result.stderr) === "permission") {
    return [
      {
        id: "docker.engine",
        label,
        state: "error",
        detail:
          "No permission to use Docker. Add this user to the docker group, then sign in again.",
        fixes: [docs("https://docs.docker.com/engine/install/linux-postinstall/")],
      },
    ];
  }
  return [
    {
      id: "docker.engine",
      label,
      state: "missing",
      detail: "Docker is installed but not running",
      fixes: [{ kind: "start-service", service: "docker" }],
    },
  ];
}

async function kubeContext(file: string, { run }: ProbeContext): Promise<Probed[]> {
  const label = "Kubernetes cluster";
  const result = await run(file, ["config", "current-context"], { timeoutMs: 10_000 });
  const context = result.stdout.trim();
  if (result.exitCode === 0 && context) {
    return [
      { id: "k8s.context", label, state: "available", detail: `Context ${context}`, fixes: [] },
    ];
  }
  return [
    {
      id: "k8s.context",
      label,
      state: "missing",
      detail: "No Kubernetes cluster is configured",
      fixes: [{ kind: "configure", setting: "kubeconfig" }],
    },
  ];
}

async function tailscaleUp(file: string, { run }: ProbeContext): Promise<Probed[]> {
  const label = "Connected to Tailscale";
  const result = await run(file, ["status", "--json"], { timeoutMs: 10_000 });
  let status: { BackendState?: string; Self?: { DNSName?: string } } = {};
  try {
    status = JSON.parse(result.stdout) as typeof status;
  } catch {
    // not running: no JSON
  }
  if (status.BackendState === "Running") {
    const name = status.Self?.DNSName?.replace(/\.$/, "");
    return [
      {
        id: "tailscale.up",
        label,
        state: "available",
        ...(name && { detail: name }),
        fixes: [],
      },
    ];
  }
  return [
    {
      id: "tailscale.up",
      label,
      state: "missing",
      detail:
        status.BackendState === "NeedsLogin"
          ? "Not signed in to Tailscale"
          : "Tailscale isn't running",
      fixes: [
        status.BackendState === "NeedsLogin"
          ? { kind: "sign-in", provider: "tailscale" }
          : { kind: "start-service", service: "tailscale" },
      ],
    },
  ];
}

/** Every host tool the daemon knows about (10-toolchain "Capability map"). */
export function toolSpecs(platform: NodeJS.Platform): ToolSpec[] {
  return [
    {
      id: "git",
      label: "Git",
      binaries: ["git"],
      versionArgs: ["--version"],
      fixes: [docs("https://git-scm.com/downloads")],
    },
    {
      id: "gh",
      label: "GitHub CLI",
      binaries: ["gh"],
      versionArgs: ["--version"],
      fixes: [docs("https://cli.github.com/")],
      deep: ghAuth,
    },
    {
      id: "docker",
      label: "Docker",
      binaries: ["docker"],
      versionArgs: ["--version"],
      fixes: [docs("https://docs.docker.com/get-started/get-docker/")],
      deep: dockerEngine,
    },
    {
      id: "kubectl",
      label: "kubectl",
      binaries: ["kubectl"],
      versionArgs: ["version", "--client"],
      fixes: [docs("https://kubernetes.io/docs/tasks/tools/")],
      deep: kubeContext,
    },
    {
      id: "cloudflared",
      label: "cloudflared",
      binaries: ["cloudflared"],
      versionArgs: ["--version"],
      managed: `cloudflared/${exe("cloudflared", platform)}`,
      fixes: [{ kind: "install-managed", tool: "cloudflared" }],
    },
    {
      id: "tailscale",
      label: "Tailscale",
      binaries: ["tailscale"],
      versionArgs: ["version"],
      fixes: [docs("https://tailscale.com/download")],
      deep: tailscaleUp,
    },
    {
      id: "ripgrep",
      label: "ripgrep",
      binaries: ["rg"],
      versionArgs: ["--version"],
      fixes: [docs("https://github.com/BurntSushi/ripgrep#installation")],
    },
    {
      id: "runtime.node",
      label: "Node.js",
      binaries: ["node"],
      versionArgs: ["--version"],
      fixes: [{ kind: "install-managed", tool: "node" }],
    },
    {
      id: "runtime.bun",
      label: "Bun",
      binaries: ["bun"],
      versionArgs: ["--version"],
      fixes: [docs("https://bun.sh/docs/installation")],
    },
    {
      id: "runtime.python",
      label: "Python",
      binaries: platform === "win32" ? ["python", "python3"] : ["python3", "python"],
      versionArgs: ["--version"],
      fixes: [docs("https://www.python.org/downloads/")],
    },
    {
      id: "pm.npm",
      label: "npm",
      binaries: ["npm"],
      versionArgs: ["--version"],
      fixes: [docs("https://docs.npmjs.com/downloading-and-installing-node-js-and-npm")],
    },
    {
      id: "pm.pnpm",
      label: "pnpm",
      binaries: ["pnpm"],
      versionArgs: ["--version"],
      fixes: [docs("https://pnpm.io/installation")],
    },
    {
      id: "pm.yarn",
      label: "Yarn",
      binaries: ["yarn"],
      versionArgs: ["--version"],
      fixes: [docs("https://yarnpkg.com/getting-started/install")],
    },
  ];
}

/** What a found executable says about itself; `error` when it doesn't run properly. */
export async function probeVersion(
  spec: ToolSpec,
  file: string,
  source: "system" | "managed",
  ctx: ProbeContext,
): Promise<Probed> {
  const base = { id: spec.id, label: spec.label, source, path: file };
  try {
    const result = await ctx.run(file, spec.versionArgs, { timeoutMs: 10_000 });
    const output = `${result.stdout}\n${result.stderr}`;
    const version = parseVersion(output);
    if (result.exitCode === 0 && version)
      return { ...base, state: "available", version, fixes: [] };
    // Windows ships a `python.exe` that only opens the Microsoft Store.
    if (ctx.platform === "win32" && /WindowsApps/i.test(file)) {
      return {
        id: spec.id,
        label: spec.label,
        state: "missing",
        detail: "Only the Microsoft Store shortcut is installed",
        fixes: [...spec.fixes],
      };
    }
    return {
      ...base,
      state: "error",
      detail: firstLine(output) || `Exited with code ${result.exitCode}`,
      fixes: [...spec.fixes],
    };
  } catch (error) {
    return {
      ...base,
      state: "error",
      detail: error instanceof Error ? error.message : String(error),
      fixes: [...spec.fixes],
    };
  }
}
