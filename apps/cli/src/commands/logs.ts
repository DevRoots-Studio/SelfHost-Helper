/** Logs: view recent logs, follow live, export paged logs, and configure retention. */
import fs from "node:fs";
import type { LogLine } from "@selfhost/contracts";
import { parseIntOption, parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { formatKeyValue, formatTimestamp, parseSince } from "../core/format.js";
import { resolveApp } from "../core/resolve.js";

function formatLogLine(line: LogLine, ctx: CliContext, timestamps: boolean): string {
  const prefix = timestamps ? `${ctx.style.dim(formatTimestamp(line.ts))} ` : "";
  if (line.stream === "stderr") return `${prefix}${ctx.style.red(line.text)}`;
  if (line.stream === "system") return `${prefix}${ctx.style.cyan(line.text)}`;
  return `${prefix}${line.text}`;
}

/** `selfhost logs <app> [-f|--follow] [-n|--lines <n>] [--timestamps]` or `export` / `retention` */
export async function runLogsCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [first, ...rest] = argv;
  if (!first) {
    throw new UsageError(
      "Usage: selfhost logs <app> [-f|--follow] [-n <lines>] | selfhost logs export <app> | selfhost logs retention",
    );
  }

  if (first === "export") {
    const { options, positionals } = parseOptions(rest, {
      format: { type: "string" },
      since: { type: "string" },
      out: { type: "string", short: "o" },
      service: { type: "string", short: "s" },
    });
    const appQuery = positionals[0];
    if (!appQuery) {
      throw new UsageError(
        "Usage: selfhost logs export <app> [--format text|ndjson] [--since 1h|24h|7d] [--out <file>]",
      );
    }
    const format = (options.format ?? "text").toLowerCase();
    if (format !== "text" && format !== "ndjson") {
      throw new UsageError('Option "--format" must be "text" or "ndjson".');
    }
    let since: number | undefined;
    if (options.since) {
      since = parseSince(options.since);
      if (since === undefined) {
        throw new UsageError(
          `Could not parse "--since ${options.since}". Use e.g. 1h, 24h, 7d, or an ISO date.`,
        );
      }
    }

    const client = await ctx.client();
    const { service } = await resolveApp(client, appQuery, options.service);
    let cursor: string | undefined;
    const chunks: string[] = [];
    for (;;) {
      const page = await client.services.exportLogs({
        id: service.id,
        format: format as "text" | "ndjson",
        ...(since !== undefined ? { since } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
      });
      if (page.text) chunks.push(page.text);
      cursor = page.cursor;
      if (page.done) break;
    }

    const fullText = chunks.join("");
    if (options.out) {
      fs.writeFileSync(options.out, fullText, "utf8");
      if (ctx.printJson({ file: options.out, bytes: Buffer.byteLength(fullText) })) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Exported logs to ${options.out}.`);
      return 0;
    }
    if (ctx.printJson({ format, text: fullText })) return 0;
    if (fullText.length > 0) {
      ctx.out.log(fullText.endsWith("\n") ? fullText.slice(0, -1) : fullText);
    }
    return 0;
  }

  if (first === "retention") {
    const [sub, ...subRest] = rest;
    const client = await ctx.client();
    if (sub === "set") {
      const { options } = parseOptions(subRest, {
        days: { type: "string" },
        "size-mb": { type: "string" },
      });
      const current = await client.logs.retention();
      const maxAgeDays =
        parseIntOption(options.days, "--days", { min: 1, max: 3650 }) ?? current.maxAgeDays;
      const maxSizeMb =
        parseIntOption(options["size-mb"], "--size-mb", { min: 16, max: 1_048_576 }) ??
        current.maxSizeMb;
      const updated = await client.logs.setRetention({ maxAgeDays, maxSizeMb });
      if (ctx.printJson(updated)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Log retention set to ${updated.maxAgeDays} days / ${updated.maxSizeMb} MB per app.`,
      );
      return 0;
    }
    const ret = await client.logs.retention();
    if (ctx.printJson(ret)) return 0;
    for (const line of formatKeyValue(
      [
        ["Max age", `${ret.maxAgeDays} days`],
        ["Max size per app", `${ret.maxSizeMb} MB`],
      ],
      ctx.style,
    )) {
      ctx.out.log(line);
    }
    return 0;
  }

  const { options, positionals } = parseOptions(argv, {
    follow: { type: "boolean", short: "f" },
    lines: { type: "string", short: "n" },
    timestamps: { type: "boolean", short: "t" },
    service: { type: "string", short: "s" },
  });
  const appQuery = positionals[0];
  if (!appQuery) throw new UsageError("Usage: selfhost logs <app> [-f|--follow] [-n <lines>]");
  const limit = parseIntOption(options.lines, "--lines", { min: 1, max: 2000 }) ?? 200;
  const timestamps = options.timestamps ?? false;
  const client = await ctx.client();
  const { service } = await resolveApp(client, appQuery, options.service);

  const initial = await client.services.logs({ id: service.id, limit });
  if (!options.follow) {
    if (ctx.printJson(initial)) return 0;
    for (const line of initial.lines) ctx.out.log(formatLogLine(line, ctx, timestamps));
    return 0;
  }

  for (const line of initial.lines) {
    if (ctx.globals.json) ctx.out.log(JSON.stringify(line));
    else ctx.out.log(formatLogLine(line, ctx, timestamps));
  }

  let cursor = initial.cursor;
  let stopped = false;
  const onStop = () => {
    stopped = true;
  };
  process.once("SIGINT", onStop);
  process.once("SIGTERM", onStop);
  try {
    while (!stopped) {
      await new Promise((resolve) => setTimeout(resolve, 750));
      if (stopped) break;
      const next = await client.services.logs({ id: service.id, cursor, limit: 500 });
      cursor = next.cursor;
      for (const line of next.lines) {
        if (ctx.globals.json) ctx.out.log(JSON.stringify(line));
        else ctx.out.log(formatLogLine(line, ctx, timestamps));
      }
    }
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
  }
  return 0;
}
