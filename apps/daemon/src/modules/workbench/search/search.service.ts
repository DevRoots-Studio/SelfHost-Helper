import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { ORPCError } from "@orpc/server";
import type { SearchMatch, SearchResult } from "@selfhost/contracts";
import type { Caller } from "../../../gateway/access.js";
import type { AppContext } from "../app-context.js";

export interface SearchInput {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
  include: string;
  exclude: string;
  limit: number;
}

/** Files above this size aren't searched (minified bundles, data dumps). */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** A search that takes longer than this returns what it found so far. */
const TIME_LIMIT_MS = 15_000;
/** Longer lines are cut to a window around the first match. */
const MAX_PREVIEW = 300;
const SNIFF_BYTES = 8000;
/** Both searches skip these (dependencies, builds), as editors do, gitignored or not. */
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  ".selfhost",
  "vendor",
  "dist",
  "build",
  ".next",
]);

const globs = (list: string) =>
  list
    .split(",")
    .map((g) => g.trim())
    .filter(Boolean);

/** Cut a long line to a window around its first match, moving the ranges with it. */
export function window(
  text: string,
  ranges: [number, number][],
): { preview: string; ranges: [number, number][] } {
  const line = text.replace(/\r?\n$/, "");
  if (line.length <= MAX_PREVIEW) return { preview: line, ranges };
  const first = ranges[0]?.[0] ?? 0;
  const start = Math.max(0, Math.min(first - 60, line.length - MAX_PREVIEW));
  const end = start + MAX_PREVIEW;
  const lead = start > 0 ? "…" : "";
  const shift = start - lead.length;
  return {
    preview: lead + line.slice(start, end) + (end < line.length ? "…" : ""),
    ranges: ranges
      .filter(([s]) => s >= start && s < end)
      .map(([s, e]) => [s - shift, Math.min(e, end) - shift]),
  };
}

/** Where the first match is on its line, for the editor to jump to. */
const located = (ranges: [number, number][]) => ({
  column: ranges[0]?.[0] ?? 0,
  length: ranges[0] ? ranges[0][1] - ranges[0][0] : 0,
});

/** Byte offsets in a UTF-8 line (ripgrep's) as character offsets (JavaScript's). */
export function charOffsets(text: string, byteRanges: [number, number][]): [number, number][] {
  const bytes = Buffer.from(text, "utf8");
  const chars = (b: number) => bytes.subarray(0, b).toString("utf8").length;
  return byteRanges.map(([s, e]) => [chars(s), chars(e)]);
}

/** The pattern the built-in search uses for the same options ripgrep gets. */
export function builtinPattern(
  input: Pick<SearchInput, "query" | "regex" | "caseSensitive" | "wholeWord">,
): RegExp {
  let source = input.regex ? input.query : input.query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (input.wholeWord) source = `\\b(?:${source})\\b`;
  try {
    return new RegExp(source, input.caseSensitive ? "gu" : "giu");
  } catch (error) {
    throw new ORPCError("BAD_REQUEST", {
      message: `That isn't a valid pattern: ${(error as Error).message}`,
    });
  }
}

/** A tiny glob matcher for the built-in search: `*`, `**`, `?`; a glob without "/" matches a file name. */
function globMatcher(list: string[]): ((rel: string) => boolean) | null {
  if (list.length === 0) return null;
  const res = list.map((g) => {
    const body = g
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*\//g, "\uE000")
      .replace(/\*\*/g, "\uE001")
      .replace(/\*/g, "[^/]*")
      .replace(/\?/g, "[^/]")
      .replace(/\uE000/g, "(?:.*/)?")
      .replace(/\uE001/g, ".*");
    return { re: new RegExp(`^${body}$`), name: !g.includes("/") };
  });
  return (rel) =>
    res.some(({ re, name }) => re.test(name ? path.posix.basename(rel) : rel) || re.test(rel));
}

/**
 * Search an app's folder (16-v0-feature-parity "Search"): with ripgrep when the engine has it
 * (managed, downloaded on first use; or the computer's own), else with a built-in walk over the
 * same kinds of files. Both stop at `limit` matches or after 15 s.
 */
export class SearchService {
  #rg: Promise<string | null> | undefined;

  constructor(
    private readonly opts: {
      ctx: AppContext;
      /** The managed ripgrep, else the computer's; null when neither can be had. */
      ripgrep: () => Promise<string | null>;
    },
  ) {}

  #ripgrep(): Promise<string | null> {
    // A failed lookup is asked again next time (a download may work later).
    this.#rg ??= this.opts.ripgrep().then((rg) => {
      if (!rg) this.#rg = undefined;
      return rg;
    });
    return this.#rg;
  }

  async search(caller: Caller, serviceId: string, input: SearchInput): Promise<SearchResult> {
    const root = this.opts.ctx.root(await this.opts.ctx.service(caller, serviceId));
    try {
      await fs.access(root);
    } catch {
      throw new ORPCError("NOT_FOUND", { message: "The app's folder isn't there anymore" });
    }
    const rg = await this.#ripgrep();
    if (rg) return this.#withRipgrep(rg, root, input);
    return this.#builtin(root, input);
  }

  #withRipgrep(rg: string, root: string, input: SearchInput): Promise<SearchResult> {
    const args = [
      "--json",
      "--no-config",
      "--hidden",
      // .gitignore counts even in a folder that isn't a Git repository.
      "--no-require-git",
      ...[...SKIP_DIRS].flatMap((d) => ["--glob", `!${d}`]),
      "--max-filesize",
      String(MAX_FILE_BYTES),
      input.caseSensitive ? "--case-sensitive" : "--ignore-case",
      ...(input.wholeWord ? ["--word-regexp"] : []),
      ...(input.regex ? [] : ["--fixed-strings"]),
      ...globs(input.include).flatMap((g) => ["--glob", g]),
      ...globs(input.exclude).flatMap((g) => ["--glob", `!${g}`]),
      "--regexp",
      input.query,
      ".",
    ];
    return new Promise((resolve, reject) => {
      const child = spawn(rg, args, {
        cwd: root,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const matches: SearchMatch[] = [];
      let truncated = false;
      let stderr = "";
      const timer = setTimeout(() => {
        truncated = true;
        child.kill();
      }, TIME_LIMIT_MS);
      child.stderr.on("data", (d: Buffer) => {
        stderr = (stderr + String(d)).slice(-2000);
      });
      const lines = createInterface({ input: child.stdout });
      // readline re-throws the stream's errors unless it has its own listener.
      lines.on("error", () => {});
      lines.on("line", (raw) => {
        if (truncated) return;
        let event: { type: string; data?: RgMatch };
        try {
          event = JSON.parse(raw) as { type: string; data?: RgMatch };
        } catch {
          return;
        }
        if (event.type !== "match" || !event.data) return;
        const d = event.data;
        const text =
          d.lines.text ??
          (d.lines.bytes ? Buffer.from(d.lines.bytes, "base64").toString("utf8") : "");
        const file =
          d.path.text ?? (d.path.bytes ? Buffer.from(d.path.bytes, "base64").toString("utf8") : "");
        const ranges = charOffsets(
          text,
          d.submatches.map((m) => [m.start, m.end] as [number, number]),
        );
        matches.push({
          path: file
            .replace(/^\.[/\\]/, "")
            .split(path.sep)
            .join("/"),
          line: d.line_number,
          ...located(ranges),
          ...window(text, ranges),
        });
        if (matches.length >= input.limit) {
          truncated = true;
          child.kill();
        }
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        // 0: found, 1: nothing found, 2: an error (a bad pattern, or some unreadable files).
        if (
          code === 2 &&
          matches.length === 0 &&
          !truncated &&
          /regex parse error|error parsing/i.test(stderr)
        ) {
          reject(
            new ORPCError("BAD_REQUEST", {
              message: `That isn't a valid pattern. ${firstLine(stderr)}`,
            }),
          );
          return;
        }
        resolve({ matches, truncated, engine: "ripgrep" });
      });
    });
  }

  async #builtin(root: string, input: SearchInput): Promise<SearchResult> {
    const pattern = builtinPattern(input);
    const include = globMatcher(globs(input.include));
    const exclude = globMatcher(globs(input.exclude));
    const deadline = Date.now() + TIME_LIMIT_MS;
    const matches: SearchMatch[] = [];
    let truncated = false;
    const walk = async (dir: string): Promise<void> => {
      let entries: import("node:fs").Dirent[];
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (truncated) return;
        if (Date.now() > deadline) {
          truncated = true;
          return;
        }
        const full = path.join(dir, entry.name);
        const rel = path.relative(root, full).split(path.sep).join("/");
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue;
          if (exclude?.(rel)) continue;
          await walk(full);
          continue;
        }
        if (!entry.isFile()) continue;
        if (include && !include(rel)) continue;
        if (exclude?.(rel)) continue;
        let bytes: Buffer;
        try {
          const s = await fs.stat(full);
          if (s.size > MAX_FILE_BYTES) continue;
          bytes = await fs.readFile(full);
        } catch {
          continue;
        }
        if (bytes.subarray(0, SNIFF_BYTES).includes(0)) continue;
        const lines = bytes.toString("utf8").split(/\n/);
        for (let i = 0; i < lines.length; i++) {
          const text = lines[i]!;
          pattern.lastIndex = 0;
          const ranges: [number, number][] = [];
          for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
            if (m[0].length === 0) {
              pattern.lastIndex++;
              continue;
            }
            ranges.push([m.index, m.index + m[0].length]);
          }
          if (ranges.length === 0) continue;
          matches.push({
            path: rel,
            line: i + 1,
            ...located(ranges),
            ...window(text.replace(/\r$/, ""), ranges),
          });
          if (matches.length >= input.limit) {
            truncated = true;
            return;
          }
        }
      }
    };
    await walk(root);
    return { matches, truncated, engine: "builtin" };
  }
}

interface RgMatch {
  path: { text?: string; bytes?: string };
  lines: { text?: string; bytes?: string };
  line_number: number;
  submatches: { start: number; end: number }[];
}

const firstLine = (s: string) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-1)[0] ?? "";
