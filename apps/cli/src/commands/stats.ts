/** Live CPU/memory stats and historical rollups (ADR-0050). */
import type { HistoryRange, ServiceStats } from "@selfhost/contracts";
import { parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import {
  colorStatus,
  formatBytes,
  formatDuration,
  formatKeyValue,
  formatTable,
  formatTimestamp,
  sparkline,
} from "../core/format.js";
import { resolveApp } from "../core/resolve.js";

const VALID_RANGES = new Set<string>(["1h", "24h", "7d", "30d"]);

function renderLiveStats(ctx: CliContext, appName: string, s: ServiceStats): string[] {
  const uptime = s.running && s.startedAt ? formatDuration(Date.now() - s.startedAt) : "—";
  const cpuStr = s.cpu !== null ? `${s.cpu.toFixed(1)}%` : "—";
  const memStr = s.memory !== null ? formatBytes(s.memory) : "—";
  const hostMemUsed = s.host.memory - s.host.freeMemory;

  const pairs: [string, string][] = [
    ["App", ctx.style.bold(appName)],
    ["State", colorStatus(s.running ? "running" : "stopped", ctx.style)],
    ["PID", s.pid !== null ? String(s.pid) : "—"],
    ["Processes", String(s.processes)],
    ["Uptime", uptime],
    ["Restarts", String(s.restarts)],
    ["CPU", cpuStr],
    ["Memory", memStr],
    [
      "Host",
      `${s.host.cores} cores, ${formatBytes(hostMemUsed)} / ${formatBytes(s.host.memory)} RAM used`,
    ],
  ];
  if (s.history.length > 1) {
    pairs.push(["CPU trend", sparkline(s.history.map((h) => h.cpu))]);
    pairs.push(["RAM trend", sparkline(s.history.map((h) => h.memory))]);
  }
  return formatKeyValue(pairs, ctx.style);
}

/** `selfhost stats <app> [--watch]` or `selfhost stats history <app> [--range 1h|24h|7d|30d]` */
export async function runStatsCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [first, ...rest] = argv;
  if (!first) {
    throw new UsageError(
      "Usage: selfhost stats <app> [--watch] | selfhost stats history <app> [--range 1h|24h|7d|30d]",
    );
  }

  if (first === "history") {
    const { options, positionals } = parseOptions(rest, {
      range: { type: "string", short: "r" },
      service: { type: "string", short: "s" },
    });
    const appQuery = positionals[0];
    if (!appQuery) {
      throw new UsageError("Usage: selfhost stats history <app> [--range 1h|24h|7d|30d]");
    }
    const range = (options.range ?? "24h").toLowerCase();
    if (!VALID_RANGES.has(range)) {
      throw new UsageError('Option "--range" must be one of: 1h, 24h, 7d, 30d.');
    }
    const client = await ctx.client();
    const { project, service } = await resolveApp(client, appQuery, options.service);
    const history = await client.stats.history({
      id: service.id,
      range: range as HistoryRange,
    });
    if (ctx.printJson(history)) return 0;
    if (history.points.length === 0) {
      ctx.out.log(`No recorded metrics for ${project.name} in the last ${range}.`);
      return 0;
    }

    const avgCpu = history.points.reduce((a, p) => a + p.cpu, 0) / history.points.length;
    const peakCpu = Math.max(...history.points.map((p) => p.cpuMax));
    const avgMem = history.points.reduce((a, p) => a + p.memory, 0) / history.points.length;
    const peakMem = Math.max(...history.points.map((p) => p.memoryMax));

    for (const line of formatKeyValue(
      [
        [
          "App",
          `${ctx.style.bold(project.name)} (${history.range}, ${history.resolution} rollups)`,
        ],
        ["Samples", String(history.points.length)],
        ["CPU", `avg ${avgCpu.toFixed(1)}% · peak ${peakCpu.toFixed(1)}%`],
        ["CPU trend", sparkline(history.points.map((p) => p.cpu))],
        ["Memory", `avg ${formatBytes(avgMem)} · peak ${formatBytes(peakMem)}`],
        ["RAM trend", sparkline(history.points.map((p) => p.memory))],
      ],
      ctx.style,
    )) {
      ctx.out.log(line);
    }

    const recent = history.points.slice(-15);
    ctx.out.log("");
    const rows = recent.map((p) => [
      formatTimestamp(p.t),
      `${p.cpu.toFixed(1)}%`,
      `${p.cpuMax.toFixed(1)}%`,
      formatBytes(p.memory),
      formatBytes(p.memoryMax),
    ]);
    for (const line of formatTable(
      [
        "TIME",
        { header: "CPU AVG", align: "right" },
        { header: "CPU PEAK", align: "right" },
        { header: "RAM AVG", align: "right" },
        { header: "RAM PEAK", align: "right" },
      ],
      rows,
      ctx.style,
    )) {
      ctx.out.log(line);
    }
    return 0;
  }

  const { options, positionals } = parseOptions(argv, {
    watch: { type: "boolean" },
    service: { type: "string", short: "s" },
  });
  const appQuery = positionals[0];
  if (!appQuery) throw new UsageError("Usage: selfhost stats <app> [--watch]");
  const client = await ctx.client();
  const { project, service } = await resolveApp(client, appQuery, options.service);

  if (!options.watch) {
    const stats = await client.stats.get({ id: service.id });
    if (ctx.printJson(stats)) return 0;
    for (const line of renderLiveStats(ctx, project.name, stats)) ctx.out.log(line);
    return 0;
  }

  let stopped = false;
  const onStop = () => {
    stopped = true;
  };
  process.once("SIGINT", onStop);
  process.once("SIGTERM", onStop);
  try {
    while (!stopped) {
      const stats = await client.stats.get({ id: service.id });
      if (ctx.globals.json) {
        ctx.out.log(JSON.stringify(stats));
      } else {
        if (process.stdout.isTTY) process.stdout.write("\x1b[2J\x1b[H");
        for (const line of renderLiveStats(ctx, project.name, stats)) ctx.out.log(line);
        ctx.out.log("");
        ctx.out.log(ctx.style.dim("Press Ctrl+C to stop watching."));
      }
      await new Promise((resolve) => setTimeout(resolve, Math.max(1000, stats.intervalMs || 2000)));
    }
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
  }
  return 0;
}
