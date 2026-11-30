import type { GitBranches, GitChange, GitCommit, GitFile } from "@selfhost/contracts";

const CHANGE: Record<string, GitChange> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "typechange",
};

export interface ParsedStatus {
  branch: string | null;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFile[];
}

/**
 * `git status --porcelain=v2 --branch -z`: NUL-separated records, with a rename's old path in
 * the record after it. Paths are taken as they are (no quoting with -z).
 */
export function parseStatus(out: string): ParsedStatus {
  const status: ParsedStatus = {
    branch: null,
    head: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    files: [],
  };
  const records = out.split("\0");
  for (let i = 0; i < records.length; i++) {
    const record = records[i]!;
    if (!record) continue;
    if (record.startsWith("# ")) {
      const [, key, ...rest] = record.split(" ");
      const value = rest.join(" ");
      if (key === "branch.oid") status.head = value === "(initial)" ? null : value.slice(0, 7);
      else if (key === "branch.head") status.branch = value === "(detached)" ? null : value;
      else if (key === "branch.upstream") status.upstream = value;
      else if (key === "branch.ab") {
        const m = /^\+(\d+) -(\d+)$/.exec(value);
        if (m) {
          status.ahead = Number(m[1]);
          status.behind = Number(m[2]);
        }
      }
      continue;
    }
    const kind = record[0];
    if (kind === "?") {
      status.files.push({
        path: record.slice(2),
        staged: null,
        unstaged: "untracked",
        conflicted: false,
      });
    } else if (kind === "1" || kind === "2") {
      // 1 XY sub mH mI mW hH hI path / 2 XY sub mH mI mW hH hI Xscore path, then the old path.
      const fields = record.split(" ");
      const xy = fields[1]!;
      const path = fields.slice(kind === "1" ? 8 : 9).join(" ");
      const file: GitFile = {
        path,
        staged: CHANGE[xy[0]!] ?? null,
        unstaged: CHANGE[xy[1]!] ?? null,
        conflicted: false,
      };
      if (kind === "2") file.from = records[++i] ?? "";
      status.files.push(file);
    } else if (kind === "u") {
      const fields = record.split(" ");
      status.files.push({
        path: fields.slice(10).join(" "),
        staged: null,
        unstaged: "modified",
        conflicted: true,
      });
    }
  }
  status.files.sort((a, b) => a.path.localeCompare(b.path));
  return status;
}

/** Fields of `git log`, separated by a unit separator, records by a record separator. */
export const LOG_FORMAT = ["%H", "%h", "%an", "%ae", "%at", "%D", "%s"].join("%x1f") + "%x1e";

export function parseLog(out: string): GitCommit[] {
  return out
    .split("\x1e")
    .map((r) => r.replace(/^\s+/, ""))
    .filter(Boolean)
    .map((record) => {
      const [hash = "", short = "", author = "", email = "", at = "0", refs = "", subject = ""] =
        record.split("\x1f");
      return {
        hash,
        short,
        author,
        email,
        at: Number(at) * 1000,
        refs: refs
          .split(", ")
          .map((r) => r.trim())
          .filter(Boolean),
        subject,
      };
    });
}

/** `git for-each-ref` over local branches, one per line, fields separated by a unit separator. */
export const BRANCH_FORMAT = [
  "%(refname:short)",
  "%(upstream:short)",
  "%(upstream:track,nobracket)",
  "%(committerdate:unix)",
  "%(HEAD)",
].join("%1f");

export function parseBranches(local: string, remote: string): GitBranches {
  let current: string | null = null;
  const branches = local
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name = "", upstream = "", track = "", at = "0", head = ""] = line.split("\x1f");
      if (head === "*") current = name;
      return {
        name,
        upstream: upstream || null,
        ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
        behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
        at: Number(at) * 1000,
      };
    });
  return {
    current,
    local: branches,
    remote: remote
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.endsWith("/HEAD") && l.includes("/")),
  };
}

/** Only network URLs: https, ssh, git, and scp-like `user@host:path`. */
export function isCloneUrl(url: string): boolean {
  if (/^(https?|ssh|git):\/\/[^\s]+$/i.test(url)) return true;
  return /^[\w.-]+@[\w.-]+:[^\s]+$/.test(url) && !url.startsWith("-");
}
