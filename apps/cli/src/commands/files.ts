/** App workbench file operations: ls, cat, write, mkdir, touch, mv, rm, search. */
import fs from "node:fs";
import { parseIntOption, parseOptions, UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { formatBytes, formatTable, formatTimestamp } from "../core/format.js";
import { resolveApp } from "../core/resolve.js";

function normalizeRelPath(p: string | undefined): string {
  if (!p || p === "." || p === "./") return "";
  return p.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

/** `selfhost files <ls|cat|write|mkdir|touch|mv|rm|search> <app> ...` */
export async function runFilesCommand(ctx: CliContext, argv: readonly string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub) {
    throw new UsageError(
      "Usage: selfhost files <ls|cat|write|mkdir|touch|mv|rm|search> <app> [args...]",
    );
  }

  switch (sub) {
    case "ls":
    case "list": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, dirPath] = positionals;
      if (!appQuery) throw new UsageError("Usage: selfhost files ls <app> [path]");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const result = await client.files.list({
        id: service.id,
        path: normalizeRelPath(dirPath),
      });
      if (ctx.printJson(result)) return 0;
      if (result.entries.length === 0) {
        ctx.out.log("(empty folder)");
        return 0;
      }
      const rows = result.entries.map((e) => [
        e.kind === "directory" ? ctx.style.blue(`${e.name}/`) : e.name,
        e.kind === "directory" ? "dir" : formatBytes(e.size),
        formatTimestamp(e.modifiedAt),
      ]);
      for (const line of formatTable(
        ["NAME", { header: "SIZE", align: "right" }, "MODIFIED"],
        rows,
        ctx.style,
      )) {
        ctx.out.log(line);
      }
      return 0;
    }

    case "cat":
    case "read": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, filePath] = positionals;
      if (!appQuery || !filePath) throw new UsageError("Usage: selfhost files cat <app> <path>");
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const file = await client.files.read({
        id: service.id,
        path: normalizeRelPath(filePath),
      });
      if (ctx.printJson(file)) return 0;
      if (file.binary) {
        ctx.out.error(`"${file.path}" is a binary file (${formatBytes(file.size)}).`);
        return 1;
      }
      if (file.tooLarge || file.content === null) {
        ctx.out.error(`"${file.path}" is too large to display (${formatBytes(file.size)}).`);
        return 1;
      }
      ctx.out.log(file.content.endsWith("\n") ? file.content.slice(0, -1) : file.content);
      return 0;
    }

    case "write": {
      const { options, positionals } = parseOptions(rest, {
        from: { type: "string" },
        content: { type: "string" },
        stdin: { type: "boolean" },
        service: { type: "string", short: "s" },
      });
      const [appQuery, filePath] = positionals;
      if (!appQuery || !filePath) {
        throw new UsageError(
          "Usage: selfhost files write <app> <path> (--from <local-file> | --content <text> | --stdin)",
        );
      }
      let content: string;
      if (options.from) {
        content = fs.readFileSync(options.from, "utf8");
      } else if (options.content !== undefined) {
        content = options.content;
      } else if (options.stdin || !ctx.prompt.isTTY) {
        content = await ctx.prompt.readStdin();
      } else {
        throw new UsageError("Provide --from <file>, --content <text>, or pipe data with --stdin.");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const stat = await client.files.write({
        id: service.id,
        path: normalizeRelPath(filePath),
        content,
      });
      if (ctx.printJson(stat)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Wrote ${stat.path} (${formatBytes(stat.size)}).`);
      return 0;
    }

    case "mkdir":
    case "touch": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, targetPath] = positionals;
      if (!appQuery || !targetPath) {
        throw new UsageError(`Usage: selfhost files ${sub} <app> <path>`);
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const stat = await client.files.create({
        id: service.id,
        path: normalizeRelPath(targetPath),
        kind: sub === "mkdir" ? "directory" : "file",
      });
      if (ctx.printJson(stat)) return 0;
      ctx.out.log(
        `${ctx.style.green("✓")} Created ${sub === "mkdir" ? "directory" : "file"} ${stat.path}.`,
      );
      return 0;
    }

    case "mv":
    case "rename": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, fromPath, toPath] = positionals;
      if (!appQuery || !fromPath || !toPath) {
        throw new UsageError("Usage: selfhost files mv <app> <from> <to>");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const stat = await client.files.rename({
        id: service.id,
        from: normalizeRelPath(fromPath),
        to: normalizeRelPath(toPath),
      });
      if (ctx.printJson(stat)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Renamed to ${stat.path}.`);
      return 0;
    }

    case "rm":
    case "delete": {
      const { options, positionals } = parseOptions(rest, {
        service: { type: "string", short: "s" },
      });
      const [appQuery, targetPath] = positionals;
      if (!appQuery || !targetPath) {
        throw new UsageError("Usage: selfhost files rm <app> <path>");
      }
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const res = await client.files.remove({
        id: service.id,
        path: normalizeRelPath(targetPath),
      });
      if (ctx.printJson(res)) return 0;
      ctx.out.log(`${ctx.style.green("✓")} Deleted ${res.path}.`);
      return 0;
    }

    case "search":
    case "grep": {
      const { options, positionals } = parseOptions(rest, {
        regex: { type: "boolean", short: "E" },
        "case-sensitive": { type: "boolean", short: "C" },
        "whole-word": { type: "boolean" },
        include: { type: "string" },
        exclude: { type: "string" },
        limit: { type: "string", short: "n" },
        service: { type: "string", short: "s" },
      });
      const [appQuery, query] = positionals;
      if (!appQuery || !query) {
        throw new UsageError(
          "Usage: selfhost files search <app> <query> [--regex] [--case-sensitive] [--whole-word] [--include <globs>] [--exclude <globs>]",
        );
      }
      const limit = parseIntOption(options.limit, "--limit", { min: 1, max: 5000 }) ?? 200;
      const client = await ctx.client();
      const { service } = await resolveApp(client, appQuery, options.service);
      const result = await client.files.search({
        id: service.id,
        query,
        regex: options.regex ?? false,
        caseSensitive: options["case-sensitive"] ?? false,
        wholeWord: options["whole-word"] ?? false,
        include: options.include ?? "",
        exclude: options.exclude ?? "",
        limit,
      });
      if (ctx.printJson(result)) return 0;
      if (result.matches.length === 0) {
        ctx.out.log("No matches found.");
        return 0;
      }
      for (const m of result.matches) {
        ctx.out.log(
          `${ctx.style.cyan(m.path)}:${ctx.style.yellow(String(m.line))}:${m.column + 1}: ${m.preview}`,
        );
      }
      if (result.truncated) {
        ctx.out.log(
          ctx.style.dim(`… results truncated at ${result.matches.length} (${result.engine}).`),
        );
      }
      return 0;
    }

    default:
      throw new UsageError(
        `Unknown files subcommand "${sub}". Use: ls, cat, write, mkdir, touch, mv, rm, search.`,
      );
  }
}
