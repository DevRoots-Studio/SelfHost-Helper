import { describe, expect, it, vi } from "vitest";
import { checkTarget, type Watcher } from "./check.js";
import { WatchProblem, type WatchTarget } from "./git-remote.js";

const target: WatchTarget = { top: "/repo", remote: "origin", branch: "main" };
const NEW = "b".repeat(40);
const OLD = "a".repeat(40);

function fakeRemote(opts: {
  remoteHead?: string | Error;
  head?: string;
  contains?: boolean;
  pull?: Error;
}) {
  return {
    remoteHead: vi.fn(async () => {
      if (opts.remoteHead instanceof Error) throw opts.remoteHead;
      return opts.remoteHead ?? NEW;
    }),
    head: vi.fn(async () => opts.head ?? OLD),
    contains: vi.fn(async () => opts.contains ?? false),
    fetch: vi.fn(async () => {}),
    pending: vi.fn(async (_top: string, commit: string) => ({
      count: 3,
      latest: { commit, subject: "Add the footer" },
    })),
    fastForward: vi.fn(async () => {
      if (opts.pull) throw opts.pull;
      return { commit: NEW, subject: "Add the footer" };
    }),
  };
}

const deployer = (id = "s-deploy"): Watcher => ({ serviceId: id, mode: "deploy", pending: null });
const notifier = (id = "s-notify", pending: Watcher["pending"] = null): Watcher => ({
  serviceId: id,
  mode: "notify",
  pending,
});

describe("checkTarget", () => {
  it("asks the remote once for every service that follows the branch", async () => {
    const remote = fakeRemote({ head: NEW });
    const outcomes = await checkTarget(remote, target, [deployer("a"), deployer("b"), notifier()]);
    expect(remote.remoteHead).toHaveBeenCalledTimes(1);
    expect([...outcomes.values()]).toEqual([
      { kind: "current", remoteCommit: NEW },
      { kind: "current", remoteCommit: NEW },
      { kind: "current", remoteCommit: NEW },
    ]);
    expect(remote.fastForward).not.toHaveBeenCalled();
  });

  it("counts a remote commit the folder already has (e.g. local commits on top) as current", async () => {
    const remote = fakeRemote({ head: "c".repeat(40), contains: true });
    const outcomes = await checkTarget(remote, target, [deployer()]);
    expect(outcomes.get("s-deploy")).toEqual({ kind: "current", remoteCommit: NEW });
    expect(remote.fastForward).not.toHaveBeenCalled();
  });

  it("pulls once and deploys every deploy-mode service; notify-mode ones are then current", async () => {
    const remote = fakeRemote({});
    const outcomes = await checkTarget(remote, target, [deployer("a"), deployer("b"), notifier()]);
    expect(remote.fastForward).toHaveBeenCalledTimes(1);
    expect(outcomes.get("a")).toEqual({
      kind: "pulled",
      remoteCommit: NEW,
      revision: { commit: NEW, subject: "Add the footer" },
    });
    expect(outcomes.get("b")?.kind).toBe("pulled");
    expect(outcomes.get("s-notify")).toEqual({ kind: "current", remoteCommit: NEW });
  });

  it("reports, and doesn't retry around, a folder it can't fast-forward", async () => {
    const remote = fakeRemote({ pull: new WatchProblem("The app's folder has a changed file") });
    const outcomes = await checkTarget(remote, target, [deployer(), notifier()]);
    expect(outcomes.get("s-deploy")).toEqual({
      kind: "blocked",
      remoteCommit: NEW,
      error: "The app's folder has a changed file",
    });
    // The notify-mode service still learns what's waiting.
    expect(outcomes.get("s-notify")).toMatchObject({ kind: "pending", pending: { count: 3 } });
  });

  it("fetches and counts what's waiting for notify-mode services, once", async () => {
    const remote = fakeRemote({});
    const outcomes = await checkTarget(remote, target, [notifier("x"), notifier("y")]);
    expect(remote.fastForward).not.toHaveBeenCalled();
    expect(remote.fetch).toHaveBeenCalledTimes(1);
    expect(outcomes.get("x")).toEqual({
      kind: "pending",
      remoteCommit: NEW,
      pending: { count: 3, latest: { commit: NEW, subject: "Add the footer" } },
    });
  });

  it("doesn't fetch again while the same commit is waiting", async () => {
    const remote = fakeRemote({});
    const waiting = { count: 2, latest: { commit: NEW, subject: "Old count" } };
    const outcomes = await checkTarget(remote, target, [notifier("x", waiting)]);
    expect(remote.fetch).not.toHaveBeenCalled();
    expect(outcomes.get("x")).toEqual({ kind: "pending", remoteCommit: NEW, pending: waiting });
  });

  it("says the remote is unreachable when ls-remote fails", async () => {
    const remote = fakeRemote({ remoteHead: new WatchProblem("Couldn't sign in") });
    const outcomes = await checkTarget(remote, target, [deployer(), notifier()]);
    expect([...outcomes.values()]).toEqual([
      { kind: "unreachable", error: "Couldn't sign in" },
      { kind: "unreachable", error: "Couldn't sign in" },
    ]);
  });

  it("lets unexpected errors through", async () => {
    const remote = fakeRemote({ remoteHead: new TypeError("bug") });
    await expect(checkTarget(remote, target, [deployer()])).rejects.toThrow("bug");
  });
});
