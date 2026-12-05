import net from "node:net";

/**
 * Resolves true once something accepts TCP connections on `port` (localhost). It hangs up
 * politely (FIN, reading whatever the app says first): a hard close arrives as a reset on macOS
 * and Windows, which crashes apps that greet each connection without handling socket errors.
 */
export function canConnect(port: number, timeoutMs = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    let settled = false;
    const settle = (ok: boolean) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => {
      settle(false);
      socket.destroy();
    });
    // Errors after the answer (the app resetting) don't change it.
    socket.on("error", () => {
      settle(false);
      socket.destroy();
    });
    socket.once("connect", () => {
      // With nothing listening, TCP can connect a socket to itself when the OS picks the target
      // port as its own source port (ports are handed out in order on Windows; 41000–41999 is in
      // Linux's ephemeral range): that is no answer.
      const self =
        socket.localPort === socket.remotePort && socket.localAddress === socket.remoteAddress;
      settle(!self);
      if (self) {
        socket.destroy();
        return;
      }
      socket.setTimeout(0);
      socket.resume();
      socket.end();
      // An app that never closes its side doesn't keep the socket open for long.
      setTimeout(() => socket.destroy(), 5000).unref();
    });
  });
}

export type StartOutcome = "ready" | "exited" | "timeout" | "cancelled";

/** The plan's own time to start (a game server generating its world), else the default. */
export function startTimeoutOf(plan: { startTimeoutSeconds?: number }, defaultMs: number): number {
  return plan.startTimeoutSeconds ? plan.startTimeoutSeconds * 1000 : defaultMs;
}

/**
 * Wait for a freshly started app (02-domain-model: starting → running). With a port it must accept
 * connections; without one (workers) it must simply still be alive after a short settle time.
 */
export async function waitUntilReady(opts: {
  port: number | undefined;
  /** False once the process has exited/crashed. */
  isAlive(): Promise<boolean>;
  timeoutMs: number;
  signal: AbortSignal;
  settleMs?: number;
  pollMs?: number;
}): Promise<StartOutcome> {
  const deadline =
    Date.now() + (opts.port === undefined ? (opts.settleMs ?? 3000) : opts.timeoutMs);
  const pollMs = opts.pollMs ?? 250;
  while (Date.now() < deadline) {
    if (opts.signal.aborted) return "cancelled";
    if (opts.port !== undefined && (await canConnect(opts.port))) return "ready";
    if (!(await opts.isAlive())) return "exited";
    await new Promise((r) => setTimeout(r, pollMs));
  }
  if (opts.port === undefined) return (await opts.isAlive()) ? "ready" : "exited";
  return "timeout";
}
