import os from "node:os";
import { localDaemonPipePath } from "@selfhost/contracts";
import { localPipeSecret } from "@selfhost/client-sdk/node";

export type ListenAddress =
  { kind: "pipe"; path: string } | { kind: "tcp"; host: string; port: number };

/** Default per-user pipe/socket for this machine (ADR-0010). */
export function defaultPipePath(): string {
  return localDaemonPipePath({
    platform: process.platform,
    username: os.userInfo().username,
    runtimeDir: process.env.XDG_RUNTIME_DIR ?? os.tmpdir(),
    secret: localPipeSecret(),
  });
}

/**
 * Resolve where the daemon listens.
 * - `SELFHOST_LISTEN=pipe` (default) or `SELFHOST_LISTEN=pipe:<path>`
 * - `SELFHOST_LISTEN=tcp:<port>` — development only; always bound to 127.0.0.1.
 *   Remote access (TLS, ADR-0010) is a separate, owner-enabled listener added later.
 */
export function resolveListenAddress(
  value: string | undefined = process.env.SELFHOST_LISTEN,
): ListenAddress {
  if (!value || value === "pipe") return { kind: "pipe", path: defaultPipePath() };
  if (value.startsWith("pipe:")) return { kind: "pipe", path: value.slice("pipe:".length) };
  if (value.startsWith("tcp:")) {
    const port = Number(value.slice("tcp:".length));
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`Invalid SELFHOST_LISTEN port: "${value}"`);
    }
    return { kind: "tcp", host: "127.0.0.1", port };
  }
  throw new Error(
    `Invalid SELFHOST_LISTEN value: "${value}" (expected "pipe", "pipe:<path>" or "tcp:<port>")`,
  );
}
