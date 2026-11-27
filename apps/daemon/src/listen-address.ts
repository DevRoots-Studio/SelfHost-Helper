import os from "node:os";
import path from "node:path";

export type ListenAddress =
  { kind: "pipe"; path: string } | { kind: "tcp"; host: string; port: number };

/**
 * Default local endpoint (ADR-0010): a named pipe on Windows, a unix socket elsewhere,
 * protected by OS permissions. No TCP listener unless explicitly requested.
 */
export function defaultPipePath(
  platform: NodeJS.Platform = process.platform,
  username: string = os.userInfo().username,
  runtimeDir: string = process.env.XDG_RUNTIME_DIR ?? os.tmpdir(),
): string {
  const safeUser = username.replace(/[^A-Za-z0-9_.-]/g, "_");
  if (platform === "win32") return `\\\\.\\pipe\\selfhost-daemon-${safeUser}`;
  return path.posix.join(runtimeDir, `selfhost-daemon-${safeUser}.sock`);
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
