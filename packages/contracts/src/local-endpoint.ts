/**
 * Default local daemon endpoint (ADR-0010), shared by daemon, client and CLI.
 * Pure: callers pass platform facts in (contracts must stay I/O-free).
 */
export interface LocalEndpointFacts {
  platform: string;
  username: string;
  /** XDG_RUNTIME_DIR or the OS temp dir; ignored on Windows. */
  runtimeDir: string;
}

export function localDaemonPipePath({
  platform,
  username,
  runtimeDir,
}: LocalEndpointFacts): string {
  const safeUser = username.replace(/[^A-Za-z0-9_.-]/g, "_");
  if (platform === "win32") return `\\\\.\\pipe\\selfhost-daemon-${safeUser}`;
  return `${runtimeDir.replace(/\/+$/, "")}/selfhost-daemon-${safeUser}.sock`;
}
