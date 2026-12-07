/**
 * Default local daemon endpoint (ADR-0010), shared by daemon, client and CLI.
 * Pure: callers pass platform facts in (contracts must stay I/O-free).
 */
export interface LocalEndpointFacts {
  platform: string;
  username: string;
  /** XDG_RUNTIME_DIR or the OS temp dir; ignored on Windows. */
  runtimeDir: string;
  /**
   * Windows only: this user's pipe secret ({@link pipeSecretFile}, ADR-0054). Named pipes live
   * in one namespace for every account on the computer, so a name anyone can work out could be
   * created first by another account. Ignored elsewhere: sockets sit in owner-only folders.
   */
  secret?: string;
}

/** What a pipe secret looks like: 128 random bits as hex. */
export const PIPE_SECRET_PATTERN = /^[0-9a-f]{32}$/;

/** `<name>-<user>`, then `-<secret>` on Windows when there is one. */
export function localPipeName(
  name: string,
  { platform, username, runtimeDir, secret }: LocalEndpointFacts,
): string {
  const safeUser = username.replace(/[^A-Za-z0-9_.-]/g, "_");
  if (platform === "win32") {
    const suffix = secret && PIPE_SECRET_PATTERN.test(secret) ? `-${secret}` : "";
    return `\\\\.\\pipe\\${name}-${safeUser}${suffix}`;
  }
  return `${runtimeDir.replace(/\/+$/, "")}/${name}-${safeUser}.sock`;
}

export function localDaemonPipePath(facts: LocalEndpointFacts): string {
  return localPipeName("selfhost-daemon", facts);
}

/**
 * Where a Windows user's pipe secret is kept (ADR-0054): their local (not roaming) app data,
 * which only they, SYSTEM and administrators can read. A pipe name only means something on one
 * computer, so the secret doesn't roam with the profile.
 */
export function pipeSecretFile({
  env,
  homedir,
}: {
  env: Record<string, string | undefined>;
  homedir: string;
}): string {
  const local = env.LOCALAPPDATA ?? `${homedir}\\AppData\\Local`;
  return `${local}\\SelfHost Helper\\pipe-secret`;
}
