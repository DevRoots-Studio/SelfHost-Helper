/** Apps (projects & services), deployments, and sidebar groups commands. */
import path from "node:path";
import type { DaemonClient } from "@selfhost/client-sdk";
import {
  RUNTIME_CHOICES,
  type Deployment,
  type Plan,
  type PlanRuntime,
  type Project,
  type Service,
  type Step,
} from "@selfhost/contracts";
import {
  parseBoolString,
  parseIntOption,
  parseNumberOption,
  parseOptions,
  UsageError,
} from "../core/args.js";
import type { CliContext } from "../core/context.js";
import {
  colorStatus,
  formatDuration,
  formatKeyValue,
  formatRelativeTime,
  formatTable,
  formatTimestamp,
} from "../core/format.js";
import { resolveApp, resolveCategory, resolveProject } from "../core/resolve.js";

/** Split a command string into argv tokens honoring single/double quotes and backslash escapes. */
export function parseCommandToStep(raw: string, forceShell = false): Step {
  const trimmed = raw.trim();
  if (!trimmed) throw new UsageError("Command cannot be empty.");
  if (forceShell || /[|&;<>`$()]/.test(trimmed)) {
    return { command: trimmed, args: [], shell: true };
  }
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escape = false;
  for (const ch of trimmed) {
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === "\\" && quote !== "'") {
      escape = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  if (tokens.length === 0) throw new UsageError("Command cannot be empty.");
  return { command: tokens[0]!, args: tokens.slice(1) };
}

function formatStep(step: Step): string {
  return step.args.length > 0 ? `${step.command} ${step.args.join(" ")}` : step.command;
}

function parseRuntimeFlag(raw: string): PlanRuntime | undefined {
  const trimmed = raw.trim();
  if (trimmed === "none" || trimmed === "off" || trimmed === "") return undefined;
  const [namePart, versionPart] = trimmed.split("@");
  const name = namePart!.trim().toLowerCase();
  const choice = RUNTIME_CHOICES.find((r) => r.name === name);
  const version = versionPart?.trim() || choice?.defaultVersion;
  if (!version) {
    const valid = RUNTIME_CHOICES.map((r) => r.name).join(", ");
    throw new UsageError(
      `Specify a version for runtime "${name}" (e.g. "${name}@latest") or use a known runtime: ${valid}.`,
    );
  }
  return {
    name,
    version,
    source: "managed",
    ...(versionPart ? {} : { flexible: true }),
  };
}

function parseEnvEntry(
  raw: string,
  secret: boolean,
): { key: string; value: string; secret: boolean } {
  const eq = raw.indexOf("=");
  if (eq <= 0) throw new UsageError(`Expected KEY=VALUE, got "${raw}".`);
  return { key: raw.slice(0, eq).trim(), value: raw.slice(eq + 1), secret };
}

function resolveHostPath(ctx: CliContext, rawPath: string, isLocal: boolean): string {
  return isLocal ? path.resolve(rawPath) : rawPath;
}

function applyPlanOverrides(
  base: Plan,
  opts: {
    runtime?: string;
    install?: string[];
    build?: string[];
    start?: string;
    staticOutput?: string;
    portProtocol?: string;
    startTimeout?: number;
    workdir?: string;
    shell?: boolean;
  },
): Plan {
  const next: Plan = { ...base };
  if (opts.runtime !== undefined) {
    const rt = parseRuntimeFlag(opts.runtime);
    if (rt) next.runtime = rt;
    else delete next.runtime;
  }
  if (opts.install && opts.install.length > 0) {
    next.install = opts.install.map((c) => parseCommandToStep(c, opts.shell));
  }
  if (opts.build && opts.build.length > 0) {
    next.build = opts.build.map((c) => parseCommandToStep(c, opts.shell));
  }
  if (opts.start !== undefined) {
    if (opts.start === "none" || opts.start === "") delete next.start;
    else next.start = parseCommandToStep(opts.start, opts.shell);
  }
  if (opts.staticOutput !== undefined) {
    if (opts.staticOutput === "none" || opts.staticOutput === "") delete next.staticOutput;
    else next.staticOutput = opts.staticOutput;
  }
  if (opts.portProtocol !== undefined) {
    const proto = opts.portProtocol.toLowerCase();
    if (proto === "none") next.ports = [];
    else if (proto === "http" || proto === "tcp") next.ports = [{ name: proto, protocol: proto }];
    else throw new UsageError('Option "--port-protocol" must be http, tcp, or none.');
  }
  if (opts.startTimeout !== undefined) {
    next.startTimeoutSeconds = opts.startTimeout;
  }
  if (opts.workdir !== undefined) {
    next.workdir = opts.workdir;
  }
  return next;
}

const TERMINAL_STATES = new Set(["running", "failed", "crashed", "stopped", "superseded"]);

/** Wait for a deployment to reach a terminal state, printing transitions along the way. */
export async function waitForDeployment(
  client: DaemonClient,
  serviceId: string,
  deploymentId: string,
  ctx: CliContext,
  pollMs = 1000,
): Promise<Deployment> {
  let lastState = "";
  for (;;) {
    const list = await client.services.deployments({ id: serviceId, limit: 20 });
    const dep = list.find((d) => d.id === deploymentId) ?? list[0];
    if (!dep) throw new Error("Deployment disappeared.");
    if (dep.state !== lastState) {
      lastState = dep.state;
      if (!ctx.globals.json) {
        ctx.out.log(
          `  #${dep.number} ${colorStatus(dep.state, ctx.style)}${dep.error ? ` — ${dep.error}` : ""}`,
        );
      }
    }
    if (TERMINAL_STATES.has(dep.state)) return dep;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

function printServiceDetails(ctx: CliContext, project: Project, service: Service): void {
  const limits =
    service.limits.cpus !== null || service.limits.memoryMb !== null
      ? `${service.limits.cpus ?? "unlimited"} CPU, ${service.limits.memoryMb ? `${service.limits.memoryMb} MB` : "unlimited"} RAM`
      : "unlimited";

  const pairs: [string, string][] = [
    ["App", `${ctx.style.bold(project.name)} (${project.slug})`],
    ["Project ID", project.id],
    ["Service ID", service.id],
    ["Status", colorStatus(service.status, ctx.style)],
    ["Kind", service.kind],
    ["Driver", service.driver],
    ["URL", service.url ?? (service.port ? `port ${service.port}` : "—")],
    ["Port", service.port !== null ? String(service.port) : "—"],
    ["Restart policy", service.restartPolicy],
    ["Auto-start", service.autoStart ? "yes" : "no"],
    ["Limits", limits],
    ["Source", service.source.path],
  ];
  if (project.description) pairs.push(["Notes", project.description]);
  if (service.plan) {
    const p = service.plan;
    pairs.push(["Detector", p.detector]);
    if (p.runtime)
      pairs.push(["Runtime", `${p.runtime.name} ${p.runtime.version} (${p.runtime.source})`]);
    if (p.install.length > 0) pairs.push(["Install", p.install.map(formatStep).join(" && ")]);
    if (p.build.length > 0) pairs.push(["Build", p.build.map(formatStep).join(" && ")]);
    if (p.start) pairs.push(["Start", formatStep(p.start)]);
    if (p.staticOutput) pairs.push(["Static output", p.staticOutput]);
    if (p.image) pairs.push(["Image", `${p.image.name} (port ${p.image.port})`]);
    if (p.startTimeoutSeconds) pairs.push(["Start timeout", `${p.startTimeoutSeconds}s`]);
  }
  if (service.latestDeployment) {
    const d = service.latestDeployment;
    pairs.push([
      "Latest deploy",
      `#${d.number} ${colorStatus(d.state, ctx.style)} (${d.trigger}, ${formatRelativeTime(d.createdAt)})`,
    ]);
    if (d.error) pairs.push(["Deploy error", ctx.style.red(d.error)]);
  }
  for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);
}

/** `selfhost deploy <app> [--wait]` */
export async function runDeployCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const { options, positionals } = parseOptions(argv, {
    wait: { type: "boolean" },
    service: { type: "string", short: "s" },
  });
  const appQuery = positionals[0];
  if (!appQuery) throw new UsageError("Usage: selfhost deploy <app> [--wait]");
  const client = await ctx.client();
  const { project, service } = await resolveApp(client, appQuery, options.service);
  const deployment = await client.services.deploy({ id: service.id });

  if (options.wait) {
    if (!ctx.globals.json) {
      ctx.out.log(`Deploying ${ctx.style.bold(project.name)} (#${deployment.number})...`);
    }
    const final = await waitForDeployment(client, service.id, deployment.id, ctx);
    if (ctx.printJson(final)) return final.state === "running" ? 0 : 1;
    if (final.state === "running") {
      const updated = await client.projects.get({ id: project.id });
      const svc = updated.services.find((s) => s.id === service.id) ?? service;
      ctx.out.log(
        `${ctx.style.green("✓")} ${ctx.style.bold(project.name)} is running${svc.url ? ` at ${svc.url}` : ""}.`,
      );
      return 0;
    }
    ctx.out.error(
      `Deployment #${final.number} ended with state "${final.state}"${final.error ? `: ${final.error}` : ""}.`,
    );
    return 1;
  }

  if (ctx.printJson(deployment)) return 0;
  ctx.out.log(
    `Queued deployment #${deployment.number} for ${ctx.style.bold(project.name)} (${colorStatus(deployment.state, ctx.style)}).`,
  );
  return 0;
}

/** `selfhost deployments <app> [--limit <n>]` */
export async function runDeploymentsCommand(
  ctx: CliContext,
  argv: readonly string[],
): Promise<number> {
  const { options, positionals } = parseOptions(argv, {
    limit: { type: "string", short: "n" },
    service: { type: "string", short: "s" },
  });
  const appQuery = positionals[0];
  if (!appQuery) throw new UsageError("Usage: selfhost deployments <app> [--limit <n>]");
  const limit = parseIntOption(options.limit, "--limit", { min: 1, max: 100 }) ?? 20;
  const client = await ctx.client();
  const { service } = await resolveApp(client, appQuery, options.service);
  const list = await client.services.deployments({ id: service.id, limit });
  if (ctx.printJson(list)) return 0;
  if (list.length === 0) {
    ctx.out.log("No deployments yet.");
    return 0;
  }
  const rows = list.map((d) => {
    const dur = d.startedAt && d.finishedAt ? formatDuration(d.finishedAt - d.startedAt) : "—";
    const rev = d.revision ? `${d.revision.commit.slice(0, 7)} ${d.revision.subject}` : "—";
    return [
      `#${d.number}`,
      colorStatus(d.state, ctx.style),
      d.trigger,
      formatTimestamp(d.createdAt),
      dur,
      rev,
      d.error ?? "",
    ];
  });
  for (const line of formatTable(
    ["#", "STATE", "TRIGGER", "CREATED", "DURATION", "REVISION", "ERROR"],
    rows,
    ctx.style,
  )) {
    ctx.out.log(line);
  }
  return 0;
}

/** `selfhost apps <list|info|detect|add|update|config|remove|deploy|stop|restart|deployments>` */
export async function runAppsCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub = "list", ...rest] = argv;

  switch (sub) {
    case "list":
    case "ls": {
      const { options } = parseOptions(rest, {
        group: { type: "string", short: "g" },
        status: { type: "string" },
      });
      const client = await ctx.client();
      const [projects, categories] = await Promise.all([
        client.projects.list(),
        client.categories.list(),
      ]);
      const catNames = new Map(categories.map((c) => [c.id, c.name]));

      let filtered = projects;
      if (options.group) {
        const lower = options.group.toLowerCase();
        filtered = filtered.filter((p) => {
          if (lower === "none" || lower === "ungrouped") return p.categoryId === null;
          const catName = p.categoryId ? catNames.get(p.categoryId) : undefined;
          return p.categoryId === options.group || catName?.toLowerCase() === lower;
        });
      }
      if (options.status) {
        const st = options.status.toLowerCase();
        filtered = filtered.filter((p) => p.services.some((s) => s.status === st));
      }

      if (ctx.printJson(filtered)) return 0;
      if (filtered.length === 0) {
        ctx.out.log('No apps found. Add one with "selfhost apps add <path>".');
        return 0;
      }

      const rows = filtered.map((p) => {
        const svc = p.services[0];
        const group = p.categoryId ? (catNames.get(p.categoryId) ?? p.categoryId) : "—";
        const addr = svc?.url ?? (svc?.port ? `:${svc.port}` : "—");
        const dep = svc?.latestDeployment
          ? `#${svc.latestDeployment.number} ${svc.latestDeployment.state}`
          : "—";
        return [
          p.name,
          svc ? colorStatus(svc.status, ctx.style) : "—",
          svc?.driver ?? "—",
          addr,
          group,
          dep,
        ];
      });
      for (const line of formatTable(
        ["NAME", "STATUS", "DRIVER", "ADDRESS", "GROUP", "DEPLOY"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "info":
    case "get":
    case "show": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const query = positionals[0];
      if (!query) throw new UsageError("Usage: selfhost apps info <app>");
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, query, options.service);
      if (ctx.printJson(project)) return 0;
      printServiceDetails(ctx, project, service);
      return 0;
    }

    case "detect": {
      const [rawPath] = rest;
      if (!rawPath) throw new UsageError("Usage: selfhost apps detect <path>");
      const { workspace, client } = await ctx.target();
      const folder = resolveHostPath(ctx, rawPath, workspace?.kind !== "remote");
      const result = await client.projects.detect({ path: folder });
      if (ctx.printJson(result)) return 0;

      const pairs: [string, string][] = [["Suggested name", result.suggestedName]];
      if (result.plan) {
        const p = result.plan;
        pairs.push(["Detector", `${p.detector} (confidence ${Math.round(p.confidence * 100)}%)`]);
        if (p.runtime) pairs.push(["Runtime", `${p.runtime.name} ${p.runtime.version}`]);
        if (p.packageManager) pairs.push(["Package manager", p.packageManager]);
        if (p.install.length > 0) pairs.push(["Install", p.install.map(formatStep).join(" && ")]);
        if (p.build.length > 0) pairs.push(["Build", p.build.map(formatStep).join(" && ")]);
        if (p.start) pairs.push(["Start", formatStep(p.start)]);
        if (p.staticOutput) pairs.push(["Static output", p.staticOutput]);
        if (p.ports.length > 0) {
          pairs.push([
            "Ports",
            p.ports
              .map((pt) => `${pt.name} (${pt.protocol}${pt.target ? `:${pt.target}` : ""})`)
              .join(", "),
          ]);
        }
      } else {
        pairs.push(["Detected", "Nothing recognised — set commands with --start when adding"]);
      }
      for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);
      if (result.explanation.length > 0) {
        ctx.out.log("");
        for (const line of result.explanation) ctx.out.log(`  • ${line}`);
      }
      if (result.warnings.length > 0) {
        ctx.out.log("");
        for (const warn of result.warnings) ctx.out.log(`  ${ctx.style.yellow("!")} ${warn}`);
      }
      return 0;
    }

    case "add":
    case "create": {
      const { options, positionals } = parseOptions(rest, {
        name: { type: "string", short: "n" },
        clone: { type: "string" },
        deploy: { type: "boolean" },
        wait: { type: "boolean" },
        env: { type: "string", short: "e", multiple: true },
        secret: { type: "string", multiple: true },
        runtime: { type: "string" },
        install: { type: "string", multiple: true },
        build: { type: "string", multiple: true },
        start: { type: "string" },
        "static-output": { type: "string" },
        "port-protocol": { type: "string" },
        "start-timeout": { type: "string" },
        workdir: { type: "string" },
        shell: { type: "boolean" },
      });
      const rawPath = positionals[0];
      if (!rawPath) {
        throw new UsageError(
          "Usage: selfhost apps add <path> [--name <name>] [--clone <git-url>] [--no-deploy]",
        );
      }
      const { workspace, client } = await ctx.target();
      const folder = resolveHostPath(ctx, rawPath, workspace?.kind !== "remote");

      if (options.clone) {
        if (!ctx.globals.json) ctx.out.log(`Cloning ${options.clone} into ${folder}...`);
        await client.git.clone({ url: options.clone, path: folder });
      }

      const detected = await client.projects.detect({ path: folder });
      const basePlan: Plan = detected.plan ?? {
        detector: "custom",
        confidence: 1,
        install: [],
        build: [],
        workdir: options.workdir ?? "",
        ports: [{ name: "http", protocol: "http" }],
        env: [],
        notes: [],
      };

      const startTimeout = parseIntOption(options["start-timeout"], "--start-timeout", {
        min: 10,
        max: 1800,
      });

      const plan = applyPlanOverrides(basePlan, {
        runtime: options.runtime,
        install: options.install,
        build: options.build,
        start: options.start,
        staticOutput: options["static-output"],
        portProtocol: options["port-protocol"],
        startTimeout,
        workdir: options.workdir,
        shell: options.shell,
      });

      if (!plan.start && !plan.staticOutput) {
        throw new UsageError(
          'Could not auto-detect how to start this folder. Provide "--start <command>" or "--static-output <dir>".',
        );
      }

      const env = [
        ...options.env.map((e) => parseEnvEntry(e, false)),
        ...options.secret.map((e) => parseEnvEntry(e, true)),
      ];

      const shouldDeploy = options.deploy ?? true;
      const project = await client.projects.create({
        name: options.name?.trim() || detected.suggestedName,
        path: folder,
        plan,
        env,
        deploy: shouldDeploy,
      });

      if (options.wait && shouldDeploy && project.services[0]?.latestDeployment) {
        const svc = project.services[0];
        if (!ctx.globals.json) {
          ctx.out.log(`Created ${ctx.style.bold(project.name)}. Waiting for deployment...`);
        }
        const final = await waitForDeployment(client, svc.id, svc.latestDeployment!.id, ctx);
        const latest = await client.projects.get({ id: project.id });
        if (ctx.printJson(latest)) return final.state === "running" ? 0 : 1;
        if (final.state === "running") {
          const updatedSvc = latest.services[0];
          ctx.out.log(
            `${ctx.style.green("✓")} ${ctx.style.bold(latest.name)} is running${updatedSvc?.url ? ` at ${updatedSvc.url}` : ""}.`,
          );
          return 0;
        }
        ctx.out.error(`Deployment failed: ${final.error ?? final.state}`);
        return 1;
      }

      if (ctx.printJson(project)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Added ${ctx.style.bold(project.name)} (${project.id})${shouldDeploy ? " — deployment started." : "."}`,
      );
      return 0;
    }

    case "update": {
      const { options, positionals } = parseOptions(rest, {
        name: { type: "string", short: "n" },
        description: { type: "string", short: "d" },
        "clear-description": { type: "boolean" },
        color: { type: "string" },
        icon: { type: "string" },
        group: { type: "string", short: "g" },
      });
      const query = positionals[0];
      if (!query) {
        throw new UsageError(
          "Usage: selfhost apps update <app> [--name ...] [--description ...] [--color ...] [--icon ...] [--group <name|none>]",
        );
      }
      const client = await ctx.client();
      const project = await resolveProject(client, query);
      let categoryId: string | null | undefined;
      if (options.group !== undefined) {
        if (options.group === "none" || options.group === "") categoryId = null;
        else categoryId = (await resolveCategory(client, options.group)).id;
      }
      const updated = await client.projects.update({
        id: project.id,
        ...(options.name !== undefined ? { name: options.name } : {}),
        ...(options["clear-description"]
          ? { description: null }
          : options.description !== undefined
            ? { description: options.description }
            : {}),
        ...(options.color !== undefined
          ? { color: options.color === "none" ? null : options.color }
          : {}),
        ...(options.icon !== undefined
          ? { icon: options.icon === "none" ? null : options.icon }
          : {}),
        ...(categoryId !== undefined ? { categoryId } : {}),
      });
      if (ctx.printJson(updated)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Updated ${ctx.style.bold(updated.name)}.`);
      return 0;
    }

    case "config":
    case "configure": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
        driver: { type: "string" },
        restart: { type: "string" },
        autostart: { type: "string" },
        port: { type: "string" },
        cpus: { type: "string" },
        memory: { type: "string" },
        runtime: { type: "string" },
        install: { type: "string", multiple: true },
        build: { type: "string", multiple: true },
        start: { type: "string" },
        "static-output": { type: "string" },
        "port-protocol": { type: "string" },
        "start-timeout": { type: "string" },
        workdir: { type: "string" },
        shell: { type: "boolean" },
      });
      const query = positionals[0];
      if (!query) {
        throw new UsageError(
          "Usage: selfhost apps config <app> [--driver native|docker] [--restart ...] [--autostart true|false] [--port <n>] [--cpus <n|none>] [--memory <mb|none>]",
        );
      }
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, query, options.service);

      if (options.driver && options.driver !== "native" && options.driver !== "docker") {
        throw new UsageError('Option "--driver" must be "native" or "docker".');
      }
      if (
        options.restart &&
        options.restart !== "never" &&
        options.restart !== "on-failure" &&
        options.restart !== "always"
      ) {
        throw new UsageError('Option "--restart" must be "never", "on-failure", or "always".');
      }

      const port = parseIntOption(options.port, "--port", { min: 1024, max: 65535 });
      const autoStart =
        options.autostart !== undefined
          ? parseBoolString(options.autostart, "--autostart")
          : undefined;

      let limits: { cpus: number | null; memoryMb: number | null } | undefined;
      if (options.cpus !== undefined || options.memory !== undefined) {
        limits = {
          cpus:
            options.cpus === undefined
              ? service.limits.cpus
              : options.cpus === "none"
                ? null
                : parseNumberOption(options.cpus, "--cpus", { min: 0.1, max: 256 })!,
          memoryMb:
            options.memory === undefined
              ? service.limits.memoryMb
              : options.memory === "none"
                ? null
                : parseIntOption(options.memory, "--memory", { min: 16, max: 1_048_576 })!,
        };
      }

      const hasPlanChange =
        options.runtime !== undefined ||
        options.install.length > 0 ||
        options.build.length > 0 ||
        options.start !== undefined ||
        options["static-output"] !== undefined ||
        options["port-protocol"] !== undefined ||
        options["start-timeout"] !== undefined ||
        options.workdir !== undefined;

      let plan: Plan | undefined;
      if (hasPlanChange) {
        const base: Plan = service.plan ?? {
          detector: "custom",
          confidence: 1,
          install: [],
          build: [],
          workdir: "",
          ports: [{ name: "http", protocol: "http" }],
          env: [],
          notes: [],
        };
        plan = applyPlanOverrides(base, {
          runtime: options.runtime,
          install: options.install,
          build: options.build,
          start: options.start,
          staticOutput: options["static-output"],
          portProtocol: options["port-protocol"],
          startTimeout: parseIntOption(options["start-timeout"], "--start-timeout", {
            min: 10,
            max: 1800,
          }),
          workdir: options.workdir,
          shell: options.shell,
        });
      }

      const updated = await client.services.update({
        id: service.id,
        ...(options.driver ? { driver: options.driver as "native" | "docker" } : {}),
        ...(options.restart
          ? { restartPolicy: options.restart as "never" | "on-failure" | "always" }
          : {}),
        ...(autoStart !== undefined ? { autoStart } : {}),
        ...(port !== undefined ? { port } : {}),
        ...(limits ? { limits } : {}),
        ...(plan ? { plan } : {}),
      });
      if (ctx.printJson(updated)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Updated configuration for ${ctx.style.bold(project.name)}.`,
      );
      return 0;
    }

    case "remove":
    case "rm":
    case "delete": {
      const { options, positionals } = parseOptions(rest, {
        "delete-data": { type: "boolean" },
        yes: { type: "boolean", short: "y" },
      });
      const query = positionals[0];
      if (!query) throw new UsageError("Usage: selfhost apps remove <app> [--delete-data] [--yes]");
      const client = await ctx.client();
      const project = await resolveProject(client, query);
      if (!options.yes) {
        if (!ctx.prompt.isTTY) {
          throw new UsageError('Pass "--yes" to confirm removing an app non-interactively.');
        }
        const ok = await ctx.prompt.confirm(
          `Remove "${project.name}"${options["delete-data"] ? " and DELETE its stored data" : ""}?`,
        );
        if (!ok) {
          ctx.out.log("Cancelled.");
          return 0;
        }
      }
      const deleted = await client.projects.delete({
        id: project.id,
        deleteData: options["delete-data"] ?? false,
      });
      if (ctx.printJson(deleted)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Removed ${ctx.style.bold(project.name)}.`);
      return 0;
    }

    case "deploy":
    case "start":
      return runDeployCommand(ctx, rest);

    case "stop": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const query = positionals[0];
      if (!query) throw new UsageError("Usage: selfhost apps stop <app>");
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, query, options.service);
      const stopped = await client.services.stop({ id: service.id });
      if (ctx.printJson(stopped)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Stopped ${ctx.style.bold(project.name)} (${colorStatus(stopped.status, ctx.style)}).`,
      );
      return 0;
    }

    case "restart": {
      const { options, positionals } = parseOptions(rest, {
        wait: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const query = positionals[0];
      if (!query) throw new UsageError("Usage: selfhost apps restart <app> [--wait]");
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, query, options.service);
      if (
        service.status === "running" ||
        service.status === "starting" ||
        service.status === "degraded"
      ) {
        await client.services.stop({ id: service.id });
      }
      const dep = await client.services.deploy({ id: service.id });
      if (options.wait) {
        const final = await waitForDeployment(client, service.id, dep.id, ctx);
        if (ctx.printJson(final)) return final.state === "running" ? 0 : 1;
        ctx.out.log(
          `${final.state === "running" ? ctx.style.green("✓") : ctx.style.red("✗")} ${ctx.style.bold(project.name)} is ${final.state}.`,
        );
        return final.state === "running" ? 0 : 1;
      }
      if (ctx.printJson(dep)) return 0;
      ctx.out.log(`Restarting ${ctx.style.bold(project.name)} (deployment #${dep.number}).`);
      return 0;
    }

    case "deployments":
      return runDeploymentsCommand(ctx, rest);

    default:
      throw new UsageError(
        `Unknown apps subcommand "${sub}". Use: list, info, detect, add, update, config, remove, deploy, stop, restart, deployments.`,
      );
  }
}

/** `selfhost groups <list|create|update|delete>` (sidebar categories) */
export async function runGroupsCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub = "list", ...rest] = argv;
  const client = await ctx.client();

  switch (sub) {
    case "list":
    case "ls": {
      const list = await client.categories.list();
      if (ctx.printJson(list)) return 0;
      if (list.length === 0) {
        ctx.out.log("No groups yet.");
        return 0;
      }
      const rows = list.map((c) => [c.name, c.color ?? "—", String(c.sortOrder), c.id]);
      for (const line of formatTable(["NAME", "COLOR", "ORDER", "ID"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "create":
    case "add": {
      const { options, positionals } = parseOptions(rest, {
        color: { type: "string" },
      });
      const name = positionals.join(" ").trim();
      if (!name) throw new UsageError("Usage: selfhost groups create <name> [--color <key>]");
      const created = await client.categories.create({ name, color: options.color ?? null });
      if (ctx.printJson(created)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Created group ${ctx.style.bold(created.name)}.`);
      return 0;
    }

    case "update": {
      const { options, positionals } = parseOptions(rest, {
        name: { type: "string", short: "n" },
        color: { type: "string" },
        order: { type: "string" },
      });
      const query = positionals[0];
      if (!query) {
        throw new UsageError(
          "Usage: selfhost groups update <group> [--name ...] [--color <key|none>] [--order <n>]",
        );
      }
      const cat = await resolveCategory(client, query);
      const sortOrder = parseIntOption(options.order, "--order", { min: 0 });
      const updated = await client.categories.update({
        id: cat.id,
        ...(options.name !== undefined ? { name: options.name } : {}),
        ...(options.color !== undefined
          ? { color: options.color === "none" ? null : options.color }
          : {}),
        ...(sortOrder !== undefined ? { sortOrder } : {}),
      });
      if (ctx.printJson(updated)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Updated group ${ctx.style.bold(updated.name)}.`);
      return 0;
    }

    case "delete":
    case "rm":
    case "remove": {
      const query = rest[0];
      if (!query) throw new UsageError("Usage: selfhost groups delete <group>");
      const cat = await resolveCategory(client, query);
      const res = await client.categories.delete({ id: cat.id });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Deleted group ${ctx.style.bold(cat.name)}.`);
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown groups subcommand "${sub}". Use: list, create, update, delete.`,
      );
  }
}
