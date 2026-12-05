import path from "node:path";
import type { CommitRef } from "@selfhost/contracts";
import { splitUpstream } from "@selfhost/domain";
import { GitError, explain, type GitCli } from "../../workbench/git/git-cli.js";

/** What a service's folder follows on its remote. */
export interface WatchTarget {
  /** The repository's top folder (services in one repository share it). */
  top: string;
  remote: string;
  branch: string;
}

/** A problem worth showing the user as it is (the check didn't crash, it found something). */
export class WatchProblem extends Error {}

/** Credentials in a URL (`https://user:token@host`) never leave the engine. */
const redact = (text: string) => text.replace(/([a-z][\w+.-]*:\/\/)[^/@\s]+@/gi, "$1");

/**
 * The Git work behind push-to-deploy (ADR-0034), on the computer's own Git (ADR-0042): find what
 * a folder follows, ask the remote for its newest commit without downloading anything, and bring
 * new commits in only by fast-forwarding, never touching uncommitted changes.
 */
export class GitRemote {
  constructor(private readonly git: GitCli) {}

  async #run(cwd: string, args: readonly string[], timeoutMs = 60_000): Promise<string> {
    try {
      return (await this.git.run(cwd, args, { timeoutMs })).stdout;
    } catch (error) {
      if (error instanceof GitError) throw new WatchProblem(redact(error.message));
      throw error;
    }
  }

  async #try(cwd: string, args: readonly string[]): Promise<string | undefined> {
    const result = await this.git.run(cwd, args, { allowFailure: true }).catch(() => undefined);
    return result?.code === 0 ? result.stdout.trim() : undefined;
  }

  /**
   * The remote and branch a folder follows: `branch` on the current branch's remote (or
   * "origin"), or with no branch set, the current branch's upstream.
   */
  async target(folder: string, branch: string | null): Promise<WatchTarget> {
    if (!this.git.available) throw new WatchProblem("Git isn't installed on this computer.");
    const top = await this.#try(folder, ["rev-parse", "--show-toplevel"]);
    if (!top) throw new WatchProblem("This app's folder isn't a Git repository.");
    const upstream = await this.#try(folder, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{upstream}",
    ]);
    const parsed = upstream ? splitUpstream(upstream) : null;
    if (branch === null) {
      if (!parsed) {
        throw new WatchProblem(
          "The current branch doesn't follow a branch on a remote. Push it, or choose the branch to follow.",
        );
      }
      return { top: path.resolve(top), ...parsed };
    }
    let remote = parsed?.remote;
    if (!remote) {
      const remotes = ((await this.#try(folder, ["remote"])) ?? "").split(/\r?\n/).filter(Boolean);
      remote = remotes.includes("origin") ? "origin" : remotes[0];
    }
    if (!remote) throw new WatchProblem("This repository has no remote to follow. Add one first.");
    return { top: path.resolve(top), remote, branch };
  }

  /** The newest commit on the remote branch, from `git ls-remote` (only ref names travel). */
  async remoteHead(target: WatchTarget): Promise<string> {
    const out = await this.#run(
      target.top,
      ["ls-remote", "--heads", target.remote, `refs/heads/${target.branch}`],
      2 * 60_000,
    );
    const line = out.split(/\r?\n/).find((l) => l.endsWith(`\trefs/heads/${target.branch}`));
    const hash = line?.split("\t")[0];
    if (!hash) throw new WatchProblem(`${target.remote} has no branch named ${target.branch}.`);
    return hash;
  }

  async head(top: string): Promise<string | undefined> {
    return this.#try(top, ["rev-parse", "-q", "--verify", "HEAD"]);
  }

  /** The branch checked out, or undefined when HEAD isn't on one. */
  async currentBranch(top: string): Promise<string | undefined> {
    return this.#try(top, ["symbolic-ref", "--short", "-q", "HEAD"]);
  }

  /** Whether `commit` is already part of HEAD's history (false when it isn't here yet). */
  async contains(top: string, commit: string): Promise<boolean> {
    const result = await this.git
      .run(top, ["merge-base", "--is-ancestor", commit, "HEAD"], { allowFailure: true })
      .catch(() => undefined);
    return result?.code === 0;
  }

  /** Download the branch's commits (updating `<remote>/<branch>`), without changing any files. */
  async fetch(target: WatchTarget): Promise<void> {
    await this.#run(
      target.top,
      ["fetch", "--quiet", "--no-tags", target.remote, target.branch],
      10 * 60_000,
    );
  }

  /** How many commits `commit` has that HEAD doesn't, and its subject (after a fetch). */
  async pending(top: string, commit: string): Promise<{ count: number; latest: CommitRef }> {
    const count = Number((await this.#run(top, ["rev-list", "--count", `HEAD..${commit}`])).trim());
    return { count: Number.isFinite(count) ? count : 0, latest: await this.commit(top, commit) };
  }

  async commit(top: string, ref = "HEAD"): Promise<CommitRef> {
    const out = await this.#run(top, ["log", "-1", "--format=%H%x00%s", ref, "--"]);
    const [commit = "", subject = ""] = out.trim().split("\0");
    return { commit, subject };
  }

  /**
   * Bring in the remote branch by fast-forwarding, and return the new HEAD. Refuses (with a
   * {@link WatchProblem}) when another branch is checked out, when tracked files have changes,
   * or when the local branch has commits of its own: it never discards or merges anything.
   */
  async fastForward(target: WatchTarget): Promise<CommitRef> {
    const { top } = target;
    const current = await this.currentBranch(top);
    if (current !== target.branch) {
      throw new WatchProblem(
        current
          ? `The app's folder is on branch ${current}, not ${target.branch}. Switch to ${target.branch} in the Git tab.`
          : `The app's folder isn't on a branch. Switch to ${target.branch} in the Git tab.`,
      );
    }
    const changes = (
      await this.#run(top, ["status", "--porcelain=v1", "--untracked-files=no"])
    ).trim();
    if (changes) {
      const files = changes.split(/\r?\n/).length;
      throw new WatchProblem(
        `The app's folder has ${files === 1 ? "a changed file" : `${files} changed files`} that ${files === 1 ? "isn't" : "aren't"} committed, so the new commits weren't pulled. Commit or discard the changes in the Git tab.`,
      );
    }
    const result = await this.git
      .run(top, ["pull", "--ff-only", "--no-rebase", "--quiet", target.remote, target.branch], {
        allowFailure: true,
        timeoutMs: 10 * 60_000,
      })
      .catch((error: unknown) => {
        if (error instanceof GitError) throw new WatchProblem(redact(error.message));
        throw error;
      });
    if (result.code !== 0) {
      const text = `${result.stdout}\n${result.stderr}`;
      if (/Not possible to fast-forward|non-fast-forward|diverg/i.test(text)) {
        throw new WatchProblem(
          `${target.branch} here has commits that aren't on ${target.remote}/${target.branch}, so the new commits can't be pulled without a merge. Merge or push in the Git tab.`,
        );
      }
      if (/would be overwritten/i.test(text)) {
        throw new WatchProblem(
          `Files in the app's folder that Git doesn't track would be overwritten by the new commits. Move them or add them to Git.\n\n${redact(explain(text))}`,
        );
      }
      throw new WatchProblem(redact(explain(text)));
    }
    return this.commit(top);
  }
}
