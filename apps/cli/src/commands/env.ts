/** Environment variables & secrets: list, get, set, unset, import. */
import fs from "node:fs";
import type { EnvVar } from "@selfhost/contracts";
import { parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { formatTable } from "../core/format.js";
import { resolveApp } from "../core/resolve.js";

/** Parse a `.env`-style file (ignoring blank lines and `#` comments). */
export function parseDotEnv(content: string): Array<{ key: string; value: string }> {
  const entries: Array<{ key: string; value: string }> = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const stripped = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eq = stripped.indexOf("=");
    if (eq <= 0) continue;
    const key = stripped.slice(0, eq).trim();
    let value = stripped.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    entries.push({ key, value });
  }
  return entries;
}

/** Merge new/updated vars into existing vars while preserving untouched secrets (value: null). */
function mergeVars(
  existing: readonly EnvVar[],
  updates: readonly { key: string; value: string; secret: boolean }[],
): Array<{ key: string; value: string | null; secret: boolean }> {
  const map = new Map<string, { key: string; value: string | null; secret: boolean }>();
  for (const v of existing) {
    map.set(v.key, {
      key: v.key,
      value: v.secret ? null : (v.value ?? ""),
      secret: v.secret,
    });
  }
  for (const u of updates) {
    map.set(u.key, { key: u.key, value: u.value, secret: u.secret });
  }
  return [...map.values()];
}

/** `selfhost env <list|get|set|unset|import> <app> ...` */
export async function runEnvCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub) {
    throw new UsageError("Usage: selfhost env <list|get|set|unset|import> <app> [args...]");
  }

  switch (sub) {
    case "list":
    case "ls": {
      const { options, positionals } = parseOptions(rest, {
        reveal: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const appQuery = positionals[0];
      if (!appQuery) throw new UsageError("Usage: selfhost env list <app> [--reveal]");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const vars = await client.services.env({ id: service.id });
      if (ctx.printJson(vars)) return 0;
      if (vars.length === 0) {
        ctx.out.log("No environment variables set.");
        return 0;
      }
      const rows = vars.map((v) => [
        v.key,
        v.secret ? ctx.style.yellow("secret") : "plain",
        v.secret
          ? options.reveal
            ? (v.value ?? ctx.style.dim("<hidden>"))
            : ctx.style.dim("••••••••")
          : (v.value ?? ""),
      ]);
      for (const line of formatTable(["KEY", "TYPE", "VALUE"], rows, ctx.style)) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "get": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, key] = positionals;
      if (!appQuery || !key) throw new UsageError("Usage: selfhost env get <app> <KEY>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const vars = await client.services.env({ id: service.id });
      const found = vars.find((v) => v.key === key);
      if (!found) throw new UsageError(`Variable "${key}" is not set.`);
      if (ctx.printJson(found)) return 0;
      if (found.value === null) {
        ctx.out.log("<hidden — requires SECRETS_READ permission>");
      } else {
        ctx.out.log(found.value);
      }
      return 0;
    }

    case "set": {
      const { options, positionals } = parseOptions(rest, {
        secret: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const [appQuery, ...pairs] = positionals;
      if (!appQuery || pairs.length === 0) {
        throw new UsageError(
          "Usage: selfhost env set <app> KEY=VALUE [KEY2=VALUE2 ...] [--secret]",
        );
      }
      const updates = pairs.map((pair) => {
        const eq = pair.indexOf("=");
        if (eq <= 0) throw new UsageError(`Expected KEY=VALUE, got "${pair}".`);
        return {
          key: pair.slice(0, eq).trim(),
          value: pair.slice(eq + 1),
          secret: options.secret ?? false,
        };
      });
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const existing = await client.services.env({ id: service.id });
      const next = await client.services.setEnv({
        id: service.id,
        vars: mergeVars(existing, updates),
      });
      if (ctx.printJson(next)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Updated ${updates.length} variable${updates.length === 1 ? "" : "s"} on ${ctx.style.bold(project.name)}. Redeploy to apply.`,
      );
      return 0;
    }

    case "unset":
    case "rm":
    case "delete": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, ...keys] = positionals;
      if (!appQuery || keys.length === 0) {
        throw new UsageError("Usage: selfhost env unset <app> KEY [KEY2 ...]");
      }
      const removeSet = new Set(keys);
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const existing = await client.services.env({ id: service.id });
      const remaining = existing
        .filter((v) => !removeSet.has(v.key))
        .map((v) => ({
          key: v.key,
          value: v.secret ? null : (v.value ?? ""),
          secret: v.secret,
        }));
      const next = await client.services.setEnv({ id: service.id, vars: remaining });
      if (ctx.printJson(next)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Removed ${keys.join(", ")} from ${ctx.style.bold(project.name)}. Redeploy to apply.`,
      );
      return 0;
    }

    case "import": {
      const { options, positionals } = parseOptions(rest, {
        secret: { type: "boolean" },
        replace: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const [appQuery, filePath] = positionals;
      if (!appQuery || !filePath) {
        throw new UsageError("Usage: selfhost env import <app> <file> [--secret] [--replace]");
      }
      const content =
        filePath === "-" ? await ctx.prompt.readStdin() : fs.readFileSync(filePath, "utf8");
      const parsed = parseDotEnv(content).map((e) => ({
        ...e,
        secret: options.secret ?? false,
      }));
      if (parsed.length === 0) {
        throw new UsageError("No KEY=VALUE entries found to import.");
      }
      const client = await ctx.client();
      const { project, service } = await resolveApp(client, appQuery, options.service);
      const vars = options.replace
        ? parsed
        : mergeVars(await client.services.env({ id: service.id }), parsed);
      const next = await client.services.setEnv({ id: service.id, vars });
      if (ctx.printJson(next)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Imported ${parsed.length} variable${parsed.length === 1 ? "" : "s"} into ${ctx.style.bold(project.name)}. Redeploy to apply.`,
      );
      return 0;
    }

    default:
      throw new UsageError(`Unknown env subcommand "${sub}". Use: list, get, set, unset, import.`);
  }
}
