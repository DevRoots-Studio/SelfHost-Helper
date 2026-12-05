import fs from "node:fs";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type {
  GitBranches,
  GitCommit,
  GitDiff,
  GitFile,
  GitStash,
  GitStatus,
  GitTag,
} from "@selfhost/contracts";
import type { ServiceRow } from "@selfhost/db";
import type { Caller } from "../../../gateway/access.js";
import type { AppContext } from "../app-context.js";
import { GitError, explain, type GitCli } from "./git-cli.js";
import {
  BRANCH_FORMAT,
  LOG_FORMAT,
  STASH_FORMAT,
  TAG_FORMAT,
  isCloneUrl,
  parseBranches,
  parseLog,
  parseStashes,
  parseStatus,
  parseTags,
} from "./git-parse.js";

/** A diff bigger than this is cut, with `truncated` set. */
const MAX_DIFF_BYTES = 1024 * 1024;
/** More changed files than this aren't listed (a missing .gitignore, usually). */
const MAX_FILES = 5000;

interface Repo {
  /** The repository's top folder. */
  top: string;
  gitDir: string;
  /** The app's folder inside it, "/"-separated ("" at the top). */
  appPath: string;
}

const EMPTY: Omit<GitStatus, "available" | "repo"> = {
  appPath: "",
  branch: null,
  head: null,
  upstream: null,
  ahead: 0,
  behind: 0,
  files: [],
  operation: null,
  identity: null,
  remotes: [],
};

/** Git for an app's folder (16-v0-feature-parity "Git", ADR-0042). */
export class GitService {
  /** Writes to one repository run one at a time (Git's index lock allows no more). */
  readonly #queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly ctx: AppContext,
    private readonly git: GitCli,
  ) {}

  async status(caller: Caller, id: string): Promise<GitStatus> {
    const service = await this.ctx.service(caller, id);
    return this.#status(service);
  }

  async diff(caller: Caller, id: string, file: string, staged: boolean): Promise<GitDiff> {
    const repo = await this.#repo(await this.ctx.service(caller, id));
    const absolute = this.#inside(repo, file);
    const status = parseStatus(
      (await this.#run(repo, ["status", "--porcelain=v2", "-z", "--", file])).stdout,
    );
    const entry = status.files.find((f) => f.path === file || f.path === `${file}/`);
    if (!staged && entry?.unstaged === "untracked") return newFileDiff(file, absolute);
    const out = (
      await this.#run(repo, [
        "diff",
        "--no-ext-diff",
        "--no-textconv",
        ...(staged ? ["--cached"] : []),
        "--",
        file,
      ])
    ).stdout;
    return cut(file, out);
  }

  async log(caller: Caller, id: string, limit: number, skip: number) {
    const repo = await this.#repo(await this.ctx.service(caller, id));
    const result = await this.#run(
      repo,
      ["log", `--format=${LOG_FORMAT}`, `--max-count=${limit + 1}`, `--skip=${skip}`],
      { allowFailure: true },
    );
    // A new repository has no commits yet: an empty history, not an error.
    const commits = result.code === 0 ? parseLog(result.stdout) : [];
    return { commits: commits.slice(0, limit), more: commits.length > limit };
  }

  async branches(caller: Caller, id: string): Promise<GitBranches> {
    return this.#branches(await this.#repo(await this.ctx.service(caller, id)));
  }

  async init(caller: Caller, id: string): Promise<GitStatus> {
    const service = await this.ctx.service(caller, id);
    const root = this.ctx.root(service);
    if (await this.#find(root)) {
      throw new ORPCError("CONFLICT", { message: "This app is already in a Git repository" });
    }
    await this.git.run(root, ["init", "-q"]).catch(fail);
    await this.git.run(root, ["symbolic-ref", "HEAD", "refs/heads/main"]).catch(fail);
    await this.ctx.audit(caller, "git.init", service.id);
    return this.#status(service);
  }

  async stage(caller: Caller, id: string, paths: readonly string[]): Promise<GitStatus> {
    return this.#write(caller, id, "git.stage", async (repo) => {
      await this.#run(repo, ["add", "-A", "--", ...(paths.length ? paths : ["."])]);
    });
  }

  async unstage(caller: Caller, id: string, paths: readonly string[]): Promise<GitStatus> {
    return this.#write(caller, id, "git.unstage", async (repo) => {
      const targets = paths.length ? paths : ["."];
      if (await this.#hasHead(repo)) await this.#run(repo, ["reset", "-q", "--", ...targets]);
      // Before the first commit there's no HEAD to reset to: take the files out of the index.
      else
        await this.#run(repo, ["rm", "--cached", "-r", "-q", "--ignore-unmatch", "--", ...targets]);
    });
  }

  async discard(caller: Caller, id: string, paths: readonly string[]): Promise<GitStatus> {
    return this.#write(
      caller,
      id,
      "git.discard",
      async (repo) => {
        for (const p of paths) this.#inside(repo, p);
        const status = parseStatus(
          (await this.#run(repo, ["status", "--porcelain=v2", "-z", "--", ...paths])).stdout,
        );
        const isUntracked = (p: string) =>
          status.files.some(
            (f) => f.unstaged === "untracked" && (f.path === p || f.path === `${p}/`),
          );
        const untracked = paths.filter(isUntracked);
        const tracked = paths.filter((p) => !isUntracked(p));
        if (untracked.length)
          await this.#run(repo, ["clean", "-f", "-d", "-q", "--", ...untracked]);
        if (tracked.length) await this.#run(repo, ["checkout", "-q", "--", ...tracked]);
      },
      { paths: paths.slice(0, 50) },
    );
  }

  async commit(caller: Caller, id: string, message: string, amend: boolean) {
    let commit: GitCommit | undefined;
    const status = await this.#write(caller, id, "git.commit", async (repo) => {
      const result = await this.#run(
        repo,
        // Only a name and email that were set: never one guessed from the account and host name.
        [
          "-c",
          "user.useConfigOnly=true",
          "commit",
          "-q",
          "--cleanup=strip",
          "-m",
          message,
          ...(amend ? ["--amend"] : []),
        ],
        { allowFailure: true, timeoutMs: 120_000 },
      );
      if (result.code !== 0) {
        const text = `${result.stdout}\n${result.stderr}`;
        if (/Please tell me who you are|empty ident|unable to auto-detect email/i.test(text)) {
          throw new ORPCError("PRECONDITION_FAILED", {
            message: "Git needs your name and email for commits.",
          });
        }
        if (/nothing (added )?to commit|no changes added to commit/i.test(text)) {
          throw new ORPCError("BAD_REQUEST", { message: "Nothing is staged to commit." });
        }
        throw new ORPCError("BAD_REQUEST", { message: explainOutput(text) });
      }
      const out = await this.#run(repo, ["log", `--format=${LOG_FORMAT}`, "-n", "1"]);
      commit = parseLog(out.stdout)[0];
    });
    return { commit: commit!, status };
  }

  async setIdentity(caller: Caller, id: string, name: string, email: string) {
    return this.#write(caller, id, "git.identity", async (repo) => {
      await this.#run(repo, ["config", "user.name", name]);
      await this.#run(repo, ["config", "user.email", email]);
    });
  }

  async checkout(
    caller: Caller,
    id: string,
    branch: string,
    create: boolean,
    from: string | undefined,
  ): Promise<GitStatus> {
    return this.#write(
      caller,
      id,
      "git.checkout",
      async (repo) => {
        await this.#run(
          repo,
          create
            ? ["switch", "-q", "-c", branch, ...(from ? [from] : [])]
            : ["switch", "-q", branch],
        );
      },
      { branch, create },
    );
  }

  async deleteBranch(caller: Caller, id: string, branch: string, force: boolean) {
    const service = await this.ctx.service(caller, id);
    const repo = await this.#repo(service);
    await this.#queued(repo, () => this.#run(repo, ["branch", force ? "-D" : "-d", branch]));
    await this.ctx.audit(caller, "git.branch_deleted", service.id, { branch });
    return this.#branches(repo);
  }

  async fetch(caller: Caller, id: string) {
    return this.#sync(caller, id, "git.fetch", () => ["fetch", "--all", "--prune"]);
  }

  async pull(caller: Caller, id: string) {
    return this.#sync(
      caller,
      id,
      "git.pull",
      (status) => {
        if (!status.upstream) {
          throw new ORPCError("PRECONDITION_FAILED", {
            message: "This branch isn't on a remote yet. Push it first.",
          });
        }
        return ["pull", "--no-rebase", "--no-edit"];
      },
      true,
    );
  }

  async push(caller: Caller, id: string, remote: string | undefined) {
    return this.#sync(caller, id, "git.push", (status, remotes) => {
      if (!status.branch) {
        throw new ORPCError("PRECONDITION_FAILED", { message: "Switch to a branch to push." });
      }
      if (status.upstream && !remote) return ["push"];
      const target = remote ?? (remotes.includes("origin") ? "origin" : remotes[0]);
      if (!target) {
        throw new ORPCError("PRECONDITION_FAILED", { message: "Add a remote to push to first." });
      }
      return ["push", "-u", target, "HEAD"];
    });
  }

  async abort(caller: Caller, id: string): Promise<GitStatus> {
    return this.#write(caller, id, "git.abort", async (repo) => {
      const operation = operationIn(repo.gitDir);
      if (!operation) throw new ORPCError("BAD_REQUEST", { message: "Nothing to stop." });
      await this.#run(repo, [operation, "--abort"]);
    });
  }

  // ---- stashes ------------------------------------------------------------------------------

  async stashes(caller: Caller, id: string) {
    const repo = await this.#repo(await this.ctx.service(caller, id));
    return { stashes: await this.#stashes(repo) };
  }

  async stashDiff(caller: Caller, id: string, hash: string): Promise<GitDiff> {
    const repo = await this.#repo(await this.ctx.service(caller, id));
    const stash = await this.#stash(repo, hash);
    // Untracked files live in the stash's third parent: `--include-untracked` shows them too
    // (Git 2.32 and later), else only the tracked changes.
    const args = ["stash", "show", "-p", "--no-ext-diff", "--no-textconv"];
    const ref = `stash@{${stash.index}}`;
    let result = await this.#run(repo, [...args, "--include-untracked", ref], {
      allowFailure: true,
    });
    if (result.code !== 0) result = await this.#run(repo, [...args, ref]);
    return cut(ref, result.stdout);
  }

  async stash(
    caller: Caller,
    id: string,
    message: string | undefined,
    includeUntracked: boolean,
  ): Promise<GitStatus> {
    return this.#write(
      caller,
      id,
      "git.stash",
      async (repo) => {
        const result = await this.#run(
          repo,
          [
            "stash",
            "push",
            ...(includeUntracked ? ["--include-untracked"] : []),
            ...(message ? ["-m", message] : []),
          ],
          { allowFailure: true, timeoutMs: 120_000, magicPaths: includeUntracked },
        );
        const text = `${result.stdout}\n${result.stderr}`;
        if (result.code === 0 && /No local changes to save/i.test(text)) {
          throw new ORPCError("BAD_REQUEST", { message: "There are no changes to stash." });
        }
        if (result.code !== 0) {
          if (/Please tell me who you are|empty ident|unable to auto-detect email/i.test(text)) {
            throw new ORPCError("PRECONDITION_FAILED", {
              message: "Git needs your name and email for stashes.",
            });
          }
          if (/You do not have the initial commit yet/i.test(text)) {
            throw new ORPCError("BAD_REQUEST", { message: "Commit once before stashing changes." });
          }
          throw new ORPCError("BAD_REQUEST", { message: explainOutput(text) });
        }
      },
      { untracked: includeUntracked },
    );
  }

  async stashApply(caller: Caller, id: string, hash: string, pop: boolean) {
    const service = await this.ctx.service(caller, id);
    const repo = await this.#repo(service);
    let conflicted = false;
    await this.#queued(repo, async () => {
      const stash = await this.#stash(repo, hash);
      const result = await this.#run(
        repo,
        ["stash", pop ? "pop" : "apply", "--quiet", `stash@{${stash.index}}`],
        { allowFailure: true, timeoutMs: 120_000 },
      );
      if (result.code === 0) return;
      // Conflicts are a result, not an error: the files show in the status, and Git keeps the
      // stash so nothing is lost. Read from the index, not the output: `--quiet` hides the
      // CONFLICT lines in newer Git.
      const unmerged = await this.#run(repo, ["ls-files", "--unmerged"]);
      if (unmerged.stdout.trim()) conflicted = true;
      else {
        const text = `${result.stdout}\n${result.stderr}`;
        throw new ORPCError("BAD_REQUEST", { message: explainOutput(text) });
      }
    });
    await this.ctx.audit(caller, pop ? "git.stash_popped" : "git.stash_applied", service.id, {
      conflicted,
    });
    return { status: await this.#status(service), conflicted };
  }

  async stashDrop(caller: Caller, id: string, hash: string) {
    const service = await this.ctx.service(caller, id);
    const repo = await this.#repo(service);
    await this.#queued(repo, async () => {
      const stash = await this.#stash(repo, hash);
      await this.#run(repo, ["stash", "drop", "--quiet", `stash@{${stash.index}}`]);
    });
    await this.ctx.audit(caller, "git.stash_dropped", service.id, { stash: hash.slice(0, 7) });
    return { stashes: await this.#stashes(repo) };
  }

  // ---- tags ---------------------------------------------------------------------------------

  async tags(caller: Caller, id: string) {
    return { tags: await this.#tags(await this.#repo(await this.ctx.service(caller, id))) };
  }

  async createTag(
    caller: Caller,
    id: string,
    name: string,
    commit: string | undefined,
    message: string | undefined,
  ) {
    const service = await this.ctx.service(caller, id);
    const repo = await this.#repo(service);
    await this.#queued(repo, async () => {
      const target = commit ?? "HEAD";
      const exists = await this.#run(repo, ["rev-parse", "-q", "--verify", `${target}^{commit}`], {
        allowFailure: true,
      });
      if (exists.code !== 0) {
        throw new ORPCError("BAD_REQUEST", {
          message: commit ? "That commit doesn't exist." : "Commit once before adding a tag.",
        });
      }
      const result = await this.#run(
        repo,
        ["tag", ...(message ? ["-a", "-m", message] : []), name, exists.stdout.trim()],
        { allowFailure: true },
      );
      if (result.code === 0) return;
      const text = `${result.stdout}\n${result.stderr}`;
      if (/already exists/i.test(text)) {
        throw new ORPCError("CONFLICT", { message: `A tag named ${name} already exists.` });
      }
      if (/Please tell me who you are|empty ident|unable to auto-detect email/i.test(text)) {
        throw new ORPCError("PRECONDITION_FAILED", {
          message: "Git needs your name and email for tags that have a message.",
        });
      }
      throw new ORPCError("BAD_REQUEST", { message: explainOutput(text) });
    });
    await this.ctx.audit(caller, "git.tag_created", service.id, {
      name,
      annotated: !!message,
      commit: commit?.slice(0, 7),
    });
    return { tags: await this.#tags(repo) };
  }

  async deleteTag(caller: Caller, id: string, name: string) {
    const service = await this.ctx.service(caller, id);
    const repo = await this.#repo(service);
    await this.#queued(repo, () => this.#run(repo, ["tag", "-d", name]));
    await this.ctx.audit(caller, "git.tag_deleted", service.id, { name });
    return { tags: await this.#tags(repo) };
  }

  /** Push one tag, or all of them. */
  async pushTags(caller: Caller, id: string, name: string | undefined, remote: string | undefined) {
    return this.#sync(
      caller,
      id,
      "git.tag_pushed",
      (_status, remotes) => {
        const target = remote ?? (remotes.includes("origin") ? "origin" : remotes[0]);
        if (!target || !remotes.includes(target)) {
          throw new ORPCError("PRECONDITION_FAILED", { message: "Add a remote to push to first." });
        }
        return name ? ["push", target, `refs/tags/${name}`] : ["push", target, "--tags"];
      },
      false,
      { name: name ?? "all" },
    );
  }

  async addRemote(caller: Caller, id: string, name: string, url: string): Promise<GitStatus> {
    if (!isCloneUrl(url)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Use an https:// or ssh address, like https://github.com/you/app.git",
      });
    }
    return this.#write(
      caller,
      id,
      "git.remote_added",
      async (repo) => {
        await this.#run(repo, ["remote", "add", name, url]);
      },
      { name },
    );
  }

  async clone(caller: Caller, url: string, target: string): Promise<{ path: string }> {
    if (!isCloneUrl(url)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "Use an https:// or ssh address, like https://github.com/you/app.git",
      });
    }
    if (!path.isAbsolute(target)) {
      throw new ORPCError("BAD_REQUEST", { message: "Choose a full folder path" });
    }
    const folder = path.resolve(target);
    if (fs.existsSync(folder) && fs.readdirSync(folder).length > 0) {
      throw new ORPCError("CONFLICT", { message: "That folder already has files in it" });
    }
    const parent = path.dirname(folder);
    if (!fs.existsSync(parent)) {
      throw new ORPCError("BAD_REQUEST", { message: `${parent} doesn't exist` });
    }
    await this.git
      .run(parent, ["clone", "-q", "--", url, folder], { timeoutMs: 15 * 60_000 })
      .catch(fail);
    await this.ctx.audit(caller, "git.cloned", folder, { url: redactUrl(url) });
    return { path: folder };
  }

  // ---- internals --------------------------------------------------------------------------

  async #status(service: ServiceRow): Promise<GitStatus> {
    if (!this.git.available) return { available: false, repo: false, ...EMPTY };
    const repo = await this.#find(this.ctx.root(service));
    if (!repo) return { available: true, repo: false, ...EMPTY };
    const [status, name, email, remotes] = await Promise.all([
      this.#run(repo, ["status", "--porcelain=v2", "--branch", "-z"]),
      this.#run(repo, ["config", "user.name"], { allowFailure: true }),
      this.#run(repo, ["config", "user.email"], { allowFailure: true }),
      this.#run(repo, ["remote", "-v"], { allowFailure: true }),
    ]);
    const parsed = parseStatus(status.stdout);
    const files: GitFile[] = parsed.files.slice(0, MAX_FILES);
    return {
      available: true,
      repo: true,
      appPath: repo.appPath,
      branch: parsed.branch,
      head: parsed.head,
      upstream: parsed.upstream,
      ahead: parsed.ahead,
      behind: parsed.behind,
      files,
      operation: operationIn(repo.gitDir),
      identity:
        name.stdout.trim() && email.stdout.trim()
          ? { name: name.stdout.trim(), email: email.stdout.trim() }
          : null,
      remotes: [
        ...new Map(
          remotes.stdout
            .split("\n")
            .map((l) => /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(l.trim()))
            .filter((m): m is RegExpExecArray => !!m)
            .map((m) => [m[1]!, { name: m[1]!, url: redactUrl(m[2]!) }]),
        ).values(),
      ],
    };
  }

  async #find(root: string): Promise<Repo | undefined> {
    const result = await this.git
      .run(root, ["rev-parse", "--show-toplevel", "--absolute-git-dir", "--show-prefix"], {
        allowFailure: true,
      })
      .catch(() => undefined);
    if (!result || result.code !== 0) return undefined;
    // Git says where the app sits in the repository itself: comparing paths would trip over
    // Windows' short names (RUNNER~1) and symlinked folders.
    const [top, gitDir, prefix = ""] = result.stdout.replace(/\r?\n$/, "").split(/\r?\n/);
    if (!top || !gitDir) return undefined;
    const appPath = prefix.trim().replace(/\/+$/, "");
    return { top: path.resolve(top), gitDir: path.resolve(gitDir), appPath };
  }

  async #repo(service: ServiceRow): Promise<Repo> {
    if (!this.git.available) {
      throw new ORPCError("PRECONDITION_FAILED", {
        message: "Git isn't installed on this computer",
      });
    }
    const repo = await this.#find(this.ctx.root(service));
    if (!repo)
      throw new ORPCError("PRECONDITION_FAILED", { message: "This app isn't in a Git repository" });
    return repo;
  }

  async #branches(repo: Repo): Promise<GitBranches> {
    const [local, remote] = await Promise.all([
      this.#run(repo, ["for-each-ref", `--format=${BRANCH_FORMAT}`, "refs/heads"]),
      this.#run(repo, ["for-each-ref", "--format=%(refname:short)", "refs/remotes"]),
    ]);
    return parseBranches(local.stdout, remote.stdout);
  }

  async #stashes(repo: Repo): Promise<GitStash[]> {
    const out = await this.#run(repo, ["stash", "list", `--format=${STASH_FORMAT}`]);
    return parseStashes(out.stdout);
  }

  /** A stash by its commit, because its position changes whenever another is saved or dropped. */
  async #stash(repo: Repo, hash: string): Promise<GitStash> {
    const stash = (await this.#stashes(repo)).find((s) => s.hash === hash);
    if (!stash) {
      throw new ORPCError("CONFLICT", { message: "That stash is gone. Refresh the list." });
    }
    return stash;
  }

  async #tags(repo: Repo): Promise<GitTag[]> {
    const out = await this.#run(repo, [
      "for-each-ref",
      "--sort=-creatordate",
      `--format=${TAG_FORMAT}`,
      "refs/tags",
    ]);
    return parseTags(out.stdout);
  }

  async #hasHead(repo: Repo): Promise<boolean> {
    const r = await this.#run(repo, ["rev-parse", "-q", "--verify", "HEAD"], {
      allowFailure: true,
    });
    return r.code === 0;
  }

  /** A path the user named, which must stay inside the repository. */
  #inside(repo: Repo, file: string): string {
    const absolute = path.resolve(repo.top, file);
    const rel = path.relative(repo.top, absolute);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new ORPCError("BAD_REQUEST", { message: "Path must stay inside the repository" });
    }
    return absolute;
  }

  #run(
    repo: Repo,
    args: readonly string[],
    opts?: { allowFailure?: boolean; timeoutMs?: number; magicPaths?: boolean },
  ) {
    return this.git.run(repo.top, args, opts).catch(fail);
  }

  #queued<T>(repo: Repo, work: () => Promise<T>): Promise<T> {
    const previous = this.#queues.get(repo.top) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    const settled = next.catch(() => undefined);
    this.#queues.set(repo.top, settled);
    void settled.then(() => {
      if (this.#queues.get(repo.top) === settled) this.#queues.delete(repo.top);
    });
    return next;
  }

  async #write(
    caller: Caller,
    id: string,
    action: string,
    work: (repo: Repo) => Promise<void>,
    metadata: Record<string, unknown> = {},
  ): Promise<GitStatus> {
    const service = await this.ctx.service(caller, id);
    const repo = await this.#repo(service);
    await this.#queued(repo, () => work(repo));
    await this.ctx.audit(caller, action, service.id, metadata);
    return this.#status(service);
  }

  async #sync(
    caller: Caller,
    id: string,
    action: string,
    args: (status: GitStatus, remotes: string[]) => string[],
    conflictsAreOk = false,
    metadata: Record<string, unknown> = {},
  ): Promise<{ output: string }> {
    const service = await this.ctx.service(caller, id);
    const repo = await this.#repo(service);
    const status = await this.#status(service);
    const command = args(
      status,
      status.remotes.map((r) => r.name),
    );
    const result = await this.#queued(repo, () =>
      this.#run(repo, command, {
        allowFailure: true,
        timeoutMs: 10 * 60_000,
      }),
    );
    const output = `${result.stdout}${result.stderr}`.trim();
    await this.ctx.audit(caller, action, service.id, { ...metadata, ok: result.code === 0 });
    if (result.code !== 0) {
      // A pull that stopped on conflicts did its job: the conflicts show in the status.
      if (conflictsAreOk && /CONFLICT|Automatic merge failed/.test(output)) {
        return { output: redactText(output) };
      }
      throw new ORPCError("BAD_REQUEST", { message: explainOutput(output) });
    }
    return { output: redactText(output) };
  }
}

function fail(error: unknown): never {
  if (error instanceof ORPCError) throw error;
  if (error instanceof GitError) throw new ORPCError("BAD_REQUEST", { message: error.message });
  throw error;
}

const explainOutput = (text: string) => redactText(explain(text));

/** An operation that stopped part way, from the files Git leaves in its folder. */
function operationIn(gitDir: string): GitStatus["operation"] {
  const has = (name: string) => fs.existsSync(path.join(gitDir, name));
  if (has("rebase-merge") || has("rebase-apply")) return "rebase";
  if (has("MERGE_HEAD")) return "merge";
  if (has("CHERRY_PICK_HEAD")) return "cherry-pick";
  if (has("REVERT_HEAD")) return "revert";
  return null;
}

/** Credentials in a URL (`https://user:token@host`) never leave the engine. */
export function redactUrl(url: string): string {
  return url.replace(/^([a-z][\w+.-]*:\/\/)[^/@\s]+@/i, "$1");
}

const redactText = (text: string) => text.replace(/([a-z][\w+.-]*:\/\/)[^/@\s]+@/gi, "$1");

/** An untracked file, shown as all added (or a folder's listing). */
function newFileDiff(file: string, absolute: string): GitDiff {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(absolute);
  } catch {
    return { path: file, diff: "", binary: false, truncated: false };
  }
  if (stat.isDirectory()) {
    const names = fs.readdirSync(absolute).slice(0, 500);
    const body = names.map((n) => `+${n}`).join("\n");
    return { path: file, diff: `new folder ${file}\n${body}`, binary: false, truncated: false };
  }
  const fd = fs.openSync(absolute, "r");
  const buffer = Buffer.alloc(Math.min(stat.size, MAX_DIFF_BYTES));
  try {
    fs.readSync(fd, buffer, 0, buffer.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  if (buffer.includes(0)) return { path: file, diff: "", binary: true, truncated: false };
  const text = buffer.toString("utf8");
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();
  const diff = [
    `--- /dev/null`,
    `+++ b/${file}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((l) => `+${l}`),
  ].join("\n");
  return { path: file, diff, binary: false, truncated: stat.size > MAX_DIFF_BYTES };
}

function cut(file: string, out: string): GitDiff {
  const binary = /^Binary files .* differ$/m.test(out) && !/^@@/m.test(out);
  if (Buffer.byteLength(out) <= MAX_DIFF_BYTES)
    return { path: file, diff: out, binary, truncated: false };
  const text = Buffer.from(out).subarray(0, MAX_DIFF_BYTES).toString("utf8");
  return { path: file, diff: text.slice(0, text.lastIndexOf("\n")), binary, truncated: true };
}
