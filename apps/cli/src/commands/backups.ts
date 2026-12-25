/** Workspace backups & restore (ADR-0051). */
import fs from "node:fs";
import path from "node:path";
import { parseIntOption, parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { formatBytes, formatKeyValue, formatTable, formatTimestamp } from "../core/format.js";

/** `selfhost backups <list|create|download|remove|passphrase|settings|restore>` */
export async function runBackupsCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub = "list", ...rest] = argv;
  const client = await ctx.client();

  switch (sub) {
    case "list":
    case "ls":
    case "status": {
      const state = await client.backups.get();
      if (ctx.printJson(state)) return 0;

      const pairs: [string, string][] = [
        ["Passphrase set", state.hasPassphrase ? ctx.style.green("yes") : ctx.style.yellow("no")],
        [
          "Schedule",
          state.settings.dailyAt
            ? `daily at ${state.settings.dailyAt} (${state.timeZone}), keep ${state.settings.keep}`
            : `manual only (keep ${state.settings.keep})`,
        ],
        ["Next scheduled", state.nextRunAt ? formatTimestamp(state.nextRunAt) : "—"],
      ];
      if (state.lastError) pairs.push(["Last error", ctx.style.red(state.lastError)]);
      for (const line of formatKeyValue(pairs, ctx.style)) ctx.out.log(line);

      if (state.backups.length === 0) {
        ctx.out.log("");
        ctx.out.log("No backups stored yet.");
        return 0;
      }
      ctx.out.log("");
      const rows = state.backups.map((b) => [
        b.name,
        formatBytes(b.size),
        b.trigger,
        b.engineVersion,
        formatTimestamp(b.createdAt),
      ]);
      for (const line of formatTable(
        ["NAME", { header: "SIZE", align: "right" }, "TRIGGER", "ENGINE", "CREATED"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "create": {
      const created = await client.backups.create();
      if (ctx.printJson(created)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Created backup ${ctx.style.bold(created.name)} (${formatBytes(created.size)}).`,
      );
      return 0;
    }

    case "download": {
      const { options, positionals } = parseOptions(rest, {
        out: { type: "string", short: "o" },
      });
      const name = positionals[0];
      if (!name) throw new UsageError("Usage: selfhost backups download <name> [--out <file>]");
      const file = await client.backups.download({ name });
      const target = options.out ? path.resolve(options.out) : path.resolve(file.name);
      const buf = Buffer.from(file.content, "base64");
      fs.writeFileSync(target, buf, { mode: 0o600 });
      if (ctx.printJson({ name: file.name, file: target, size: buf.length })) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Saved ${file.name} (${formatBytes(buf.length)}) to ${target}.`,
      );
      return 0;
    }

    case "remove":
    case "rm":
    case "delete": {
      const [name] = rest;
      if (!name) throw new UsageError("Usage: selfhost backups remove <name>");
      const res = await client.backups.remove({ name });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Deleted backup ${res.name}.`);
      return 0;
    }

    case "passphrase": {
      const { options, positionals } = parseOptions(rest, {
        stdin: { type: "boolean" },
      });
      let passphrase = positionals[0];
      if (!passphrase) {
        if (options.stdin || !ctx.prompt.isTTY) {
          passphrase = (await ctx.prompt.readStdin()).trim();
        } else {
          passphrase = await ctx.prompt.askSecret("Backup passphrase (min 8 chars): ");
        }
      }
      if (!passphrase || passphrase.length < 8) {
        throw new UsageError("Passphrase must be at least 8 characters.");
      }
      const state = await client.backups.setPassphrase({ passphrase });
      if (ctx.printJson(state)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Backup passphrase saved.`);
      return 0;
    }

    case "settings": {
      const { options } = parseOptions(rest, {
        daily: { type: "string" },
        keep: { type: "string" },
      });
      if (options.daily === undefined && options.keep === undefined) {
        return runBackupsCommand(ctx, ["list"]);
      }
      const current = await client.backups.get();
      const dailyAt =
        options.daily === undefined
          ? current.settings.dailyAt
          : options.daily === "off" || options.daily === "none"
            ? null
            : options.daily;
      const keep =
        parseIntOption(options.keep, "--keep", { min: 1, max: 365 }) ?? current.settings.keep;
      const updated = await client.backups.setSettings({ dailyAt, keep });
      if (ctx.printJson(updated)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Backup settings updated (${updated.settings.dailyAt ? `daily at ${updated.settings.dailyAt}` : "manual only"}, keep ${updated.settings.keep}).`,
      );
      return 0;
    }

    case "restore": {
      const { options, positionals } = parseOptions(rest, {
        name: { type: "string" },
        file: { type: "string" },
        passphrase: { type: "string", short: "p" },
        "passphrase-stdin": { type: "boolean" },
        yes: { type: "boolean", short: "y" },
      });
      const name = options.name ?? (!options.file ? positionals[0] : undefined);
      const filePath = options.file;
      if (!name && !filePath) {
        throw new UsageError(
          "Usage: selfhost backups restore (--name <backup-name> | --file <path>) [--passphrase <pass> | --passphrase-stdin] [--yes]",
        );
      }
      if (name && filePath) {
        throw new UsageError("Specify either --name or --file, not both.");
      }
      if (!options.yes) {
        if (!ctx.prompt.isTTY) {
          throw new UsageError('Pass "--yes" to confirm restoring a backup non-interactively.');
        }
        const ok = await ctx.prompt.confirm(
          "Restoring replaces the entire workspace and restarts the engine. Continue?",
        );
        if (!ok) {
          ctx.out.log("Cancelled.");
          return 0;
        }
      }
      let passphrase = options.passphrase;
      if (!passphrase) {
        if (options["passphrase-stdin"] || !ctx.prompt.isTTY) {
          passphrase = (await ctx.prompt.readStdin()).trim();
        } else {
          passphrase = await ctx.prompt.askSecret("Backup passphrase: ");
        }
      }
      if (!passphrase) throw new UsageError("Passphrase is required to restore a backup.");

      const content = filePath ? fs.readFileSync(filePath).toString("base64") : undefined;
      const result = await client.backups.restore({
        ...(name ? { name } : {}),
        ...(content ? { content } : {}),
        passphrase,
      });
      if (ctx.printJson(result)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Restored workspace ${ctx.style.bold(result.workspace)}.${result.restartsEngine ? " The engine is restarting." : ""}`,
      );
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown backups subcommand "${sub}". Use: list, create, download, remove, passphrase, settings, restore.`,
      );
  }
}
