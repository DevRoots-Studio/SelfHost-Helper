import type {
  GitBranches,
  GitChange,
  GitCommit,
  GitFile,
  GitStash,
  GitTag,
} from "@selfhost/contracts";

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

/** `git stash list`: hash, reflog selector (`stash@{0}`), commit time, reflog subject. */
export const STASH_FORMAT = ["%H", "%gd", "%ct", "%gs"].join("%x1f") + "%x1e";

export function parseStashes(out: string): GitStash[] {
  return out
    .split("\x1e")
    .map((r) => r.replace(/^\s+/, ""))
    .filter(Boolean)
    .map((record, position) => {
      const [hash = "", selector = "", at = "0", subject = ""] = record.split("\x1f");
      // "On main: my message", or "WIP on main: abc1234 subject" when none was given (kept
      // whole, so it reads as Git's own). A detached HEAD says "(no branch)".
      const text = subject.trim();
      const m = /^(WIP on|On) (.*?): ([\s\S]*)$/.exec(text);
      return {
        hash,
        index: Number(/\{(\d+)\}/.exec(selector)?.[1] ?? position),
        message: !m ? text : m[1] === "WIP on" ? text : m[3]!,
        branch: m?.[2] && m[2] !== "(no branch)" ? m[2] : null,
        at: Number(at) * 1000,
      };
    });
}

/**
 * `git for-each-ref refs/tags`, one record each. The `*` fields are those of the commit an
 * annotated tag points to, and are empty for a lightweight tag.
 */
export const TAG_FORMAT =
  [
    "%(refname:short)",
    "%(objecttype)",
    "%(objectname)",
    "%(*objectname)",
    "%(creatordate:unix)",
    "%(taggername)",
    "%(*subject)",
    "%(subject)",
    "%(contents)",
  ].join("%1f") + "%1e";

export function parseTags(out: string): GitTag[] {
  return out
    .split("\x1e")
    .map((r) => r.replace(/^\n+/, ""))
    .filter(Boolean)
    .map((record) => {
      const [
        name = "",
        type = "",
        object = "",
        peeled = "",
        at = "0",
        tagger = "",
        commitSubject = "",
        subject = "",
        contents = "",
      ] = record.split("\x1f");
      const annotated = type === "tag";
      const hash = annotated && peeled ? peeled : object;
      return {
        name,
        hash,
        short: hash.slice(0, 7),
        subject: annotated ? commitSubject : subject,
        annotated,
        message: annotated ? contents.trim() || null : null,
        tagger: annotated ? tagger || null : null,
        at: Number(at) * 1000,
      };
    });
}

/** Only network URLs: https, ssh, git, and scp-like `user@host:path`. */
export function isCloneUrl(url: string): boolean {
  if (/^(https?|ssh|git):\/\/[^\s]+$/i.test(url)) return true;
  return /^[\w.-]+@[\w.-]+:[^\s]+$/.test(url) && !url.startsWith("-");
}
