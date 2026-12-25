/** Live workspace events stream (`events`) and starter examples / onboarding (`examples`). */
import { ONBOARDING_EXAMPLES, type OnboardingExampleId } from "@selfhost/contracts";
import { UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { formatKeyValue, formatTable, formatTimestamp } from "../core/format.js";

const VALID_EXAMPLES = new Set<string>(ONBOARDING_EXAMPLES.map((e) => e.id));

/** `selfhost events` — stream live workspace domain events (reconnects automatically). */
export async function runEventsCommand(ctx: CliContext): Promise<number> {
  const client = await ctx.client();
  const ac = new AbortController();
  const onStop = () => ac.abort();
  process.once("SIGINT", onStop);
  process.once("SIGTERM", onStop);

  if (!ctx.globals.json) {
    ctx.out.log(ctx.style.dim("Listening for workspace events (Ctrl+C to stop)..."));
  }

  try {
    while (!ac.signal.aborted) {
      try {
        const stream = await client.events.stream(undefined, { signal: ac.signal });
        for await (const event of stream) {
          if (ctx.globals.json) {
            ctx.out.log(JSON.stringify(event));
          } else {
            const { type, at, workspaceId: _ws, ...details } = event;
            const summary = Object.entries(details)
              .filter(([, v]) => v !== null && v !== undefined)
              .map(([k, v]) => `${k}=${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
              .join(" ");
            ctx.out.log(
              `${ctx.style.dim(formatTimestamp(at))}  ${ctx.style.cyan(type)}  ${summary}`.trimEnd(),
            );
          }
        }
        // Stream ended cleanly (access token expiry): reconnect cleanly.
        if (!ac.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      } catch (error) {
        if (ac.signal.aborted) break;
        throw error;
      }
    }
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
  }
  return 0;
}

/** `selfhost examples <list|start|status|complete>` */
export async function runExamplesCommand(
  ctx: CliContext,
  argv: readonly string[],
): Promise<number> {
  const [sub = "list", ...rest] = argv;

  switch (sub) {
    case "list":
    case "ls": {
      if (ctx.printJson(ONBOARDING_EXAMPLES)) return 0;
      const rows = ONBOARDING_EXAMPLES.map((e) => [e.id, e.language, e.title, e.description]);
      for (const line of formatTable(["ID", "LANGUAGE", "TITLE", "DESCRIPTION"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "start": {
      const [id] = rest;
      if (!id || !VALID_EXAMPLES.has(id)) {
        throw new UsageError(
          `Usage: selfhost examples start <example-id>\nAvailable: ${[...VALID_EXAMPLES].join(", ")}`,
        );
      }
      const client = await ctx.client();
      const state = await client.onboarding.start({ example: id as OnboardingExampleId });
      if (ctx.printJson(state)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Started example ${ctx.style.bold(id)}${state.projectId ? ` (project ${state.projectId})` : ""}.`,
      );
      return 0;
    }

    case "status": {
      const client = await ctx.client();
      const state = await client.onboarding.get();
      if (ctx.printJson(state)) return 0;
      for (const line of formatKeyValue(
        [
          ["Onboarding done", state.done ? "yes" : "no"],
          ["Example project", state.projectId ?? "—"],
        ],
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "complete": {
      const client = await ctx.client();
      const state = await client.onboarding.complete();
      if (ctx.printJson(state)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Marked onboarding complete.`);
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown examples subcommand "${sub}". Use: list, start, status, complete.`,
      );
  }
}
