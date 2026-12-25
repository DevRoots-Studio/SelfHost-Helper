/** Remote command execution in an app folder (`exec` and `terminal`). */
import readline from "node:readline";
import { parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { colorStatus, formatDuration, formatTable, formatTimestamp } from "../core/format.js";
import { resolveApp } from "../core/resolve.js";

async function executeAndStream(
  ctx: CliContext,
  appQuery: string,
  command: string,
  opts: { service?: string; detach?: boolean },
): Promise<number> {
  const client = await ctx.client();
  const { service } = await resolveApp(client, appQuery, opts.service);
  const initialFeed = await client.terminal.feed({ id: service.id });
  let cursor = initialFeed.cursor;

  const session = await client.terminal.run({ id: service.id, command });
  if (opts.detach) {
    if (ctx.printJson(session)) return 0;
    ctx.out.log(`Started session ${session.id}: ${session.command}`);
    return 0;
  }

  let killedBySignal = false;
  const onSignal = () => {
    killedBySignal = true;
    void client.terminal.kill({ sessionId: session.id }).catch(() => undefined);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  // Forward interactive input lines to the running remote command when attached to a TTY.
  let rl: readline.Interface | undefined;
  if (ctx.prompt.isTTY && !ctx.globals.json) {
    rl = readline.createInterface({ input: process.stdin });
    rl.on("line", (line) => {
      void client.terminal.input({ sessionId: session.id, data: line }).catch(() => undefined);
    });
  }

  try {
    let latest = session;
    for (;;) {
      const feed = await client.terminal.feed({ id: service.id, cursor });
      cursor = feed.cursor;
      for (const line of feed.lines) {
        if (line.sessionId !== session.id) continue;
        if (ctx.globals.json) {
          ctx.out.log(JSON.stringify(line));
        } else if (line.stream === "stderr") {
          ctx.out.error(line.text);
        } else if (line.stream === "system") {
          ctx.out.log(ctx.style.cyan(line.text));
        } else if (line.stream === "stdout") {
          ctx.out.log(line.text);
        }
      }
      latest = feed.sessions.find((s) => s.id === session.id) ?? latest;
      if (latest.state !== "running") {
        if (ctx.globals.json) ctx.out.log(JSON.stringify({ session: latest }));
        if (latest.exitCode !== null) return latest.exitCode;
        return latest.state === "exited" ? 0 : killedBySignal ? 130 : 1;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  } finally {
    rl?.close();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

/** `selfhost exec <app> [--detach] [--] <command...>` */
export async function runExecCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const { options, positionals, passthrough } = parseOptions(
    argv,
    {
      detach: { type: "boolean", short: "d" },
      service: { type: "string", short: "s" },
    },
    { allowUnknown: true },
  );
  const [appQuery, ...cmdParts] = positionals;
  const fullParts = [...cmdParts, ...passthrough];
  const command = fullParts.join(" ").trim();
  if (!appQuery || !command) {
    throw new UsageError("Usage: selfhost exec <app> [--detach] [--] <command...>");
  }
  return executeAndStream(ctx, appQuery, command, {
    service: options.service,
    detach: options.detach,
  });
}

/** `selfhost terminal <run|sessions|kill|clear>` */
export async function runTerminalCommand(
  ctx: CliContext,
  argv: readonly string[],
): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub) {
    throw new UsageError("Usage: selfhost terminal <run|sessions|kill|clear> ...");
  }

  switch (sub) {
    case "run":
      return runExecCommand(ctx, rest);

    case "sessions":
    case "list":
    case "ls": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost terminal sessions <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const feed = await client.terminal.feed({ id: service.id });
      if (ctx.printJson(feed.sessions)) return 0;
      if (feed.sessions.length === 0) {
        ctx.out.log("No terminal sessions.");
        return 0;
      }
      const rows = feed.sessions.map((s) => [
        s.id,
        colorStatus(s.state, ctx.style),
        s.exitCode !== null ? String(s.exitCode) : "—",
        s.finishedAt ? formatDuration(s.finishedAt - s.startedAt) : "running",
        formatTimestamp(s.startedAt),
        s.command,
      ]);
      for (const line of formatTable(
        ["SESSION", "STATE", "EXIT", "DURATION", "STARTED", "COMMAND"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "kill": {
      const [sessionId] = rest;
      if (!sessionId) throw new UsageError("Usage: selfhost terminal kill <session-id>");
      const client = await ctx.client();
      const killed = await client.terminal.kill({ sessionId });
      if (ctx.printJson(killed)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Killed session ${killed.id} (${killed.state}).`);
      return 0;
    }

    case "clear": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost terminal clear <app>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const result = await client.terminal.clear({ id: service.id });
      if (ctx.printJson(result)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Cleared ${result.cleared} finished session${result.cleared === 1 ? "" : "s"}.`,
      );
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown terminal subcommand "${sub}". Use: run, sessions, kill, clear.`,
      );
  }
}
