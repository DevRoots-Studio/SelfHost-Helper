import { z } from "zod";
import { base } from "../meta.js";

/**
 * Working on an app in place (16-v0-feature-parity): its files, a console to run commands in its
 * folder, and a public address through Cloudflare. All are scoped to one service.
 */

const Id = z.string().min(1).max(64);

/** Path inside the app folder, "/"-separated and relative ("" is the folder itself). */
export const FilePathSchema = z
  .string()
  .max(1000)
  .refine((p) => !p.startsWith("/") && !/^[a-zA-Z]:/.test(p), "Path must be relative");

// ---- files ---------------------------------------------------------------------------------

export const FileEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  kind: z.enum(["file", "directory"]),
  size: z.number().int(),
  modifiedAt: z.number().int(),
});
export type FileEntry = z.infer<typeof FileEntrySchema>;

export const FileContentSchema = z.object({
  path: z.string(),
  /** null when the file is binary or too large to edit. */
  content: z.string().nullable(),
  binary: z.boolean(),
  tooLarge: z.boolean(),
  size: z.number().int(),
  modifiedAt: z.number().int(),
});
export type FileContent = z.infer<typeof FileContentSchema>;

/** One line that matched a search, with where on it the query was found. */
export const SearchMatchSchema = z.object({
  /** Relative to the app folder, with forward slashes. */
  path: z.string(),
  /** 1-based. */
  line: z.number().int(),
  /** 0-based character offset of the first match on the full line (the preview may be cut). */
  column: z.number().int(),
  /** Its length, in characters. */
  length: z.number().int(),
  /** The line's text, cut to a window around the match when it's very long. */
  preview: z.string(),
  /** [start, end) character offsets of each match in `preview`. */
  ranges: z.array(z.tuple([z.number().int(), z.number().int()])),
});
export type SearchMatch = z.infer<typeof SearchMatchSchema>;

export const SearchResultSchema = z.object({
  matches: z.array(SearchMatchSchema),
  /** More matched than `limit`: the list stops there. */
  truncated: z.boolean(),
  /** ripgrep when it's available, else a slower built-in search over the same files. */
  engine: z.enum(["ripgrep", "builtin"]),
});
export type SearchResult = z.infer<typeof SearchResultSchema>;

/** Comma-separated globs, e.g. "src/**, *.ts" (no absolute paths or "..": they can't escape). */
const GlobList = z
  .string()
  .max(500)
  .refine((v) => !/(^|[,\s])(\/|[a-zA-Z]:)|\.\./.test(v), "Globs are relative to the app folder");

const FileStat = z.object({
  path: z.string(),
  size: z.number().int(),
  modifiedAt: z.number().int(),
});

const read = {
  access: { kind: "permission", permissions: ["FILES_READ"], scope: "project" },
} as const;
const write = {
  access: { kind: "permission", permissions: ["FILES_WRITE"], scope: "project" },
} as const;

export const filesContract = {
  /** One folder level, folders first. */
  list: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/files" })
    .input(z.object({ id: Id, path: FilePathSchema.default("") }))
    .output(z.object({ path: z.string(), entries: z.array(FileEntrySchema) })),
  read: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/files/content" })
    .input(z.object({ id: Id, path: FilePathSchema }))
    .output(FileContentSchema),
  /** Save a text file. With `expectedModifiedAt`, refuses (CONFLICT) if it changed meanwhile. */
  write: base
    .meta(write)
    .route({ method: "PUT", path: "/services/{id}/files/content" })
    .input(
      z.object({
        id: Id,
        path: FilePathSchema,
        content: z.string().max(5_000_000),
        expectedModifiedAt: z.number().int().optional(),
      }),
    )
    .output(FileStat),
  create: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/files" })
    .input(z.object({ id: Id, path: FilePathSchema, kind: z.enum(["file", "directory"]) }))
    .output(FileStat),
  rename: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/files/rename" })
    .input(z.object({ id: Id, from: FilePathSchema, to: FilePathSchema }))
    .output(FileStat),
  remove: base
    .meta(write)
    .route({ method: "DELETE", path: "/services/{id}/files" })
    .input(z.object({ id: Id, path: FilePathSchema }))
    .output(z.object({ path: z.string() })),
  /**
   * Search the app folder's text files (16-v0-feature-parity "Search"). Ignores what Git ignores,
   * `.git` itself, binary files and files over 2 MB. Plain text unless `regex`.
   */
  search: base
    .meta(read)
    .route({ method: "POST", path: "/services/{id}/files/search" })
    .input(
      z.object({
        id: Id,
        query: z.string().min(1).max(500),
        regex: z.boolean().default(false),
        caseSensitive: z.boolean().default(false),
        wholeWord: z.boolean().default(false),
        include: GlobList.default(""),
        exclude: GlobList.default(""),
        limit: z.number().int().min(1).max(5000).default(2000),
      }),
    )
    .output(SearchResultSchema),
};

// ---- terminal ------------------------------------------------------------------------------

export const TerminalSessionSchema = z.object({
  id: z.string(),
  serviceId: z.string(),
  command: z.string(),
  state: z.enum(["running", "exited", "killed", "failed"]),
  exitCode: z.number().int().nullable(),
  startedByUserId: z.string(),
  startedAt: z.number().int(),
  finishedAt: z.number().int().nullable(),
});
export type TerminalSession = z.infer<typeof TerminalSessionSchema>;

export const TerminalLineSchema = z.object({
  seq: z.number().int(),
  sessionId: z.string(),
  stream: z.enum(["stdout", "stderr", "stdin", "system"]),
  text: z.string(),
  ts: z.number().int(),
});
export type TerminalLine = z.infer<typeof TerminalLineSchema>;

const terminal = {
  access: { kind: "permission", permissions: ["TERMINAL_OPEN"], scope: "project" },
} as const;

export const terminalContract = {
  /** Run a shell command in the app folder, with the app's settings and runtime on PATH. */
  run: base
    .meta(terminal)
    .route({ method: "POST", path: "/services/{id}/terminal" })
    .input(z.object({ id: Id, command: z.string().trim().min(1).max(4000) }))
    .output(TerminalSessionSchema),
  /** Recent commands of a service and their output after `cursor` (poll to follow). */
  feed: base
    .meta(terminal)
    .route({ method: "GET", path: "/services/{id}/terminal" })
    .input(z.object({ id: Id, cursor: z.coerce.number().int().min(0).optional() }))
    .output(
      z.object({
        sessions: z.array(TerminalSessionSchema),
        lines: z.array(TerminalLineSchema),
        cursor: z.number().int(),
      }),
    ),
  /** Type into a running command (a newline is added). */
  input: base
    .meta(terminal)
    .route({ method: "POST", path: "/terminal/{sessionId}/input" })
    .input(z.object({ sessionId: Id, data: z.string().max(4000) }))
    .output(TerminalSessionSchema),
  kill: base
    .meta(terminal)
    .route({ method: "POST", path: "/terminal/{sessionId}/kill" })
    .input(z.object({ sessionId: Id }))
    .output(TerminalSessionSchema),
  /** Forget finished commands and their output. */
  clear: base
    .meta(terminal)
    .route({ method: "DELETE", path: "/services/{id}/terminal" })
    .input(z.object({ id: Id }))
    .output(z.object({ cleared: z.number().int() })),
};

// ---- tunnels -------------------------------------------------------------------------------

export const TunnelStatusSchema = z.object({
  configured: z.boolean(),
  kind: z.enum(["quick", "token"]).nullable(),
  hostname: z.string().nullable(),
  /** Starts again with the daemon. */
  autoStart: z.boolean(),
  state: z.enum(["off", "installing", "starting", "online", "failed"]),
  /** The public address once it's online. */
  publicUrl: z.string().nullable(),
  error: z.string().nullable(),
  /** Last lines from cloudflared. */
  logs: z.array(z.string()),
});
export type TunnelStatus = z.infer<typeof TunnelStatusSchema>;

const Hostname = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(
    /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    "Enter a hostname like app.example.com",
  );

export const tunnelsContract = {
  get: base
    .meta({ access: { kind: "permission", permissions: ["EXPOSURE_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/services/{id}/tunnel" })
    .input(z.object({ id: Id }))
    .output(TunnelStatusSchema),
  /**
   * Put the app online. `quick` needs no account (random trycloudflare.com address);
   * `token` runs the user's named tunnel. Omit `token` to reuse the stored one.
   */
  start: base
    .meta({ access: { kind: "permission", permissions: ["EXPOSURE_MANAGE"], scope: "project" } })
    .route({ method: "POST", path: "/services/{id}/tunnel" })
    .input(
      z.object({
        id: Id,
        kind: z.enum(["quick", "token"]),
        token: z.string().trim().min(20).max(4000).optional(),
        hostname: Hostname.optional(),
        autoStart: z.boolean().default(false),
      }),
    )
    .output(TunnelStatusSchema),
  stop: base
    .meta({ access: { kind: "permission", permissions: ["EXPOSURE_MANAGE"], scope: "project" } })
    .route({ method: "POST", path: "/services/{id}/tunnel/stop" })
    .input(z.object({ id: Id }))
    .output(TunnelStatusSchema),
  /** Stop and forget the tunnel, including its stored token. */
  remove: base
    .meta({ access: { kind: "permission", permissions: ["EXPOSURE_MANAGE"], scope: "project" } })
    .route({ method: "DELETE", path: "/services/{id}/tunnel" })
    .input(z.object({ id: Id }))
    .output(TunnelStatusSchema),
};

export const StatsSampleSchema = z.object({
  t: z.number().int(),
  /** Percent of one CPU core (can exceed 100 on several cores). */
  cpu: z.number().min(0),
  memory: z.number().int().min(0),
});
export type StatsSample = z.infer<typeof StatsSampleSchema>;

export const ServiceStatsSchema = z.object({
  running: z.boolean(),
  pid: z.number().int().nullable(),
  startedAt: z.number().int().nullable(),
  restarts: z.number().int().min(0),
  /** Processes in the app's tree (the app and everything it started). */
  processes: z.number().int().min(0),
  cpu: z.number().min(0).nullable(),
  memory: z.number().int().min(0).nullable(),
  /** Oldest first; one sample every `intervalMs` while someone is looking. */
  history: z.array(StatsSampleSchema),
  intervalMs: z.number().int(),
  host: z.object({
    cores: z.number().int(),
    memory: z.number().int(),
    freeMemory: z.number().int(),
  }),
});
export type ServiceStats = z.infer<typeof ServiceStatsSchema>;

/** One period of an app's recorded history: average and peak (ADR-0050). */
export const HistoryPointSchema = z.object({
  /** Start of the period (epoch ms). */
  t: z.number().int(),
  /** Percent of one CPU core. */
  cpu: z.number().min(0),
  cpuMax: z.number().min(0),
  memory: z.number().int().min(0),
  memoryMax: z.number().int().min(0),
});
export type HistoryPoint = z.infer<typeof HistoryPointSchema>;

export const HistoryRangeSchema = z.enum(["1h", "24h", "7d", "30d"]);
export type HistoryRange = z.infer<typeof HistoryRangeSchema>;

export const ServiceHistorySchema = z.object({
  range: HistoryRangeSchema,
  /** Each point covers a minute (1h, 24h) or an hour (7d, 30d). */
  resolution: z.enum(["minute", "hour"]),
  /** Oldest first. Periods while the app wasn't running have no point. */
  points: z.array(HistoryPointSchema),
});
export type ServiceHistory = z.infer<typeof ServiceHistorySchema>;

export const statsContract = {
  /** CPU and memory of the app's process tree now, and the last minutes (live samples). */
  get: base
    .meta({ access: { kind: "permission", permissions: ["METRICS_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/services/{id}/stats" })
    .input(z.object({ id: Id }))
    .output(ServiceStatsSchema),
  /** CPU and memory over time, recorded while the app runs (ADR-0050). */
  history: base
    .meta({ access: { kind: "permission", permissions: ["METRICS_VIEW"], scope: "project" } })
    .route({ method: "GET", path: "/services/{id}/stats/history" })
    .input(z.object({ id: Id, range: HistoryRangeSchema }))
    .output(ServiceHistorySchema),
};
