import { SHUTDOWN_SINCE, type HelloOutput } from "@selfhost/contracts";

/**
 * After the app updates, the engine from before keeps running: it outlives the app (ADR-0014)
 * and runs from its own copy (ADR-0057). When it's older than the engine this app ships, ask it
 * to stop and start the new one (ADR-0058). Apps keep running under the supervisor (ADR-0013).
 * A newer engine is left alone: its database may already be past what this app's engine knows.
 */

/** Compares `1.2.3` and `1.2.3-beta.1` style versions; a release sorts after its pre-releases. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [main = "", pre] = v.trim().replace(/^v/i, "").split("-", 2) as [string, string?];
    return { parts: main.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return 1;
  if (y.pre === undefined) return -1;
  const xs = x.pre.split(".");
  const ys = y.pre.split(".");
  for (let i = 0; i < Math.max(xs.length, ys.length); i++) {
    const p = xs[i];
    const q = ys[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p) ? Number(p) : undefined;
    const qn = /^\d+$/.test(q) ? Number(q) : undefined;
    if (pn !== undefined && qn !== undefined) {
      if (pn !== qn) return Math.sign(pn - qn);
    } else if (p !== q) {
      if (pn !== undefined) return -1; // numbers sort before words
      if (qn !== undefined) return 1;
      return p < q ? -1 : 1;
    }
  }
  return 0;
}

export type SwapResult =
  | { swapped: false; reason: "current" | "newer" | "too-old-to-ask" }
  | { swapped: true; from: string };

export interface SwapDeps {
  /** The version of the engine this app ships (the app's own). */
  appVersion: string;
  /** The running engine's handshake. */
  hello(): Promise<HelloOutput>;
  /** Asks the running engine to stop (`system.shutdown`). */
  shutdown(): Promise<unknown>;
  /** Whether an engine answers on the local pipe. */
  running(): Promise<boolean>;
  /** Starts this app's engine and waits until it answers. */
  start(): Promise<void>;
  /** How long to wait for the old engine to stop (default 30 s: it closes its connections). */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function swapOlderEngine(deps: SwapDeps): Promise<SwapResult> {
  const hello = await deps.hello();
  const order = compareVersions(hello.daemonVersion, deps.appVersion);
  if (order === 0) return { swapped: false, reason: "current" };
  if (order > 0) return { swapped: false, reason: "newer" };
  const api = hello.apiVersion;
  const canAsk =
    api.major > SHUTDOWN_SINCE.major ||
    (api.major === SHUTDOWN_SINCE.major && api.minor >= SHUTDOWN_SINCE.minor);
  // Its login agent starts the new copy at the next login instead.
  if (!canAsk) return { swapped: false, reason: "too-old-to-ask" };

  await deps.shutdown();
  const sleep = deps.sleep ?? wait;
  const deadline = Date.now() + (deps.timeoutMs ?? 30_000);
  while (await deps.running()) {
    if (Date.now() > deadline) {
      throw new Error(
        `The engine from before the update (${hello.daemonVersion}) didn't stop, so the new ` +
          "one wasn't started. Restart your computer to finish the update.",
      );
    }
    await sleep(250);
  }
  await deps.start();
  return { swapped: true, from: hello.daemonVersion };
}
