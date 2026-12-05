import type { CommitRef } from "@selfhost/contracts";
import { WatchProblem, type GitRemote, type WatchTarget } from "./git-remote.js";

/** A service that follows a remote branch, as one check sees it. */
export interface Watcher {
  serviceId: string;
  mode: "deploy" | "notify";
  /** What it last found waiting (notify mode), to skip a fetch when nothing changed. */
  pending: { count: number; latest: CommitRef } | null;
}

/** What one check found for one service. */
export type CheckOutcome =
  /** The folder already has the remote's newest commit. */
  | { kind: "current"; remoteCommit: string }
  /** New commits are waiting for someone to deploy them (notify mode). */
  | { kind: "pending"; remoteCommit: string; pending: { count: number; latest: CommitRef } }
  /** New commits were pulled; deploy `revision` (deploy mode). */
  | { kind: "pulled"; remoteCommit: string; revision: CommitRef }
  /** The remote has new commits, but they couldn't be brought in (e.g. uncommitted changes). */
  | { kind: "blocked"; remoteCommit: string; error: string }
  /** The remote couldn't be asked (offline, signed out …): back off. */
  | { kind: "unreachable"; error: string };

type Remote = Pick<
  GitRemote,
  "remoteHead" | "head" | "contains" | "fetch" | "pending" | "fastForward"
>;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Check one remote branch for every service that follows it (ADR-0034): one `git ls-remote`
 * however many services share the repository. When it has commits the folder lacks, services
 * set to deploy get them by fast-forward; services set to notify learn how many are waiting.
 */
export async function checkTarget(
  remote: Remote,
  target: WatchTarget,
  watchers: readonly Watcher[],
): Promise<Map<string, CheckOutcome>> {
  const all = (outcome: CheckOutcome) => new Map(watchers.map((w) => [w.serviceId, outcome]));
  let remoteCommit: string;
  try {
    remoteCommit = await remote.remoteHead(target);
  } catch (error) {
    if (!(error instanceof WatchProblem)) throw error;
    return all({ kind: "unreachable", error: error.message });
  }

  const head = await remote.head(target.top);
  if (head === remoteCommit || (head && (await remote.contains(target.top, remoteCommit)))) {
    return all({ kind: "current", remoteCommit });
  }

  let pulled: CommitRef | undefined;
  let blocked: string | undefined;
  if (watchers.some((w) => w.mode === "deploy")) {
    try {
      pulled = await remote.fastForward(target);
    } catch (error) {
      if (!(error instanceof WatchProblem)) throw error;
      blocked = error.message;
    }
  }

  const outcomes = new Map<string, CheckOutcome>();
  let fetched: Promise<void> | undefined;
  for (const w of watchers) {
    if (pulled) {
      // Deploy-mode services deploy it; notify-mode ones sharing the folder have it already.
      outcomes.set(
        w.serviceId,
        w.mode === "deploy"
          ? { kind: "pulled", remoteCommit, revision: pulled }
          : { kind: "current", remoteCommit },
      );
      continue;
    }
    if (w.mode === "deploy") {
      outcomes.set(w.serviceId, { kind: "blocked", remoteCommit, error: blocked ?? "" });
      continue;
    }
    if (w.pending?.latest.commit === remoteCommit) {
      outcomes.set(w.serviceId, { kind: "pending", remoteCommit, pending: w.pending });
      continue;
    }
    try {
      await (fetched ??= remote.fetch(target));
      const pending = await remote.pending(target.top, remoteCommit);
      outcomes.set(w.serviceId, { kind: "pending", remoteCommit, pending });
    } catch (error) {
      outcomes.set(w.serviceId, { kind: "unreachable", error: message(error) });
    }
  }
  return outcomes;
}
