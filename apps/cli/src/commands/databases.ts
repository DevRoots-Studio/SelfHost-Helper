/** One-click databases (ADR-0053): list engines, create database, connect to app. */
import { DATABASE_ENGINES, type DatabaseEngine } from "@selfhost/contracts";
import { parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { formatTable } from "../core/format.js";
import { resolveApp } from "../core/resolve.js";

const ENGINE_IDS = new Set<string>(DATABASE_ENGINES.map((e) => e.id));

/** `selfhost db <engines|create|connect>` */
export async function runDatabasesCommand(
  ctx: CliContext,
  argv: readonly string[],
): Promise<number> {
  const [sub = "engines", ...rest] = argv;

  switch (sub) {
    case "engines":
    case "list": {
      if (ctx.printJson(DATABASE_ENGINES)) return 0;
      const rows = DATABASE_ENGINES.map((e) => [
        e.id,
        e.label,
        e.image,
        String(e.port),
        e.connection.key,
      ]);
      for (const line of formatTable(
        ["ENGINE", "LABEL", "IMAGE", "PORT", "ENV KEY"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "create":
    case "add": {
      const [engine, ...nameParts] = rest;
      const name = nameParts.join(" ").trim();
      if (!engine || !name) {
        throw new UsageError(
          `Usage: selfhost db create <engine> <name>\nEngines: ${[...ENGINE_IDS].join(", ")}`,
        );
      }
      const normalized = engine.toLowerCase();
      if (!ENGINE_IDS.has(normalized)) {
        throw new UsageError(
          `Unknown database engine "${engine}". Supported: ${[...ENGINE_IDS].join(", ")}.`,
        );
      }
      const client = await ctx.client();
      const project = await client.projects.createDatabase({
        engine: normalized as DatabaseEngine["id"],
        name,
      });
      if (ctx.printJson(project)) return 0;
      const svc = project.services[0];
      ctx.out.log(
        `${ctx.style.green("✓")} Created ${normalized} database ${ctx.style.bold(project.name)} (${project.id})${svc?.port ? ` on port ${svc.port}` : ""}.`,
      );
      return 0;
    }

    case "connect": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, dbQuery] = positionals;
      if (!appQuery || !dbQuery) {
        throw new UsageError("Usage: selfhost db connect <app> <database>");
      }
      const client = await ctx.client();
      const [app, db] = await Promise.all([
        resolveApp(client, appQuery, options.service),
        resolveApp(client, dbQuery),
      ]);
      const env = await client.projects.connectDatabase({
        id: app.service.id,
        databaseId: db.service.id,
      });
      if (ctx.printJson(env)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Connected ${ctx.style.bold(db.project.name)} to ${ctx.style.bold(app.project.name)}. Redeploy the app to apply.`,
      );
      return 0;
    }

    default:
      throw new UsageError(`Unknown db subcommand "${sub}". Use: engines, create, connect.`);
  }
}
