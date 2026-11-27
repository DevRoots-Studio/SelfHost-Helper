/**
 * Default daemon data directory (03-daemon), shared by daemon and CLI.
 * Pure: callers pass platform facts in (contracts must stay I/O-free).
 */
export interface DataDirFacts {
  platform: string;
  env: Record<string, string | undefined>;
  homedir: string;
}

const APP_DIR = "SelfHost Helper";

export function defaultDataDir({ platform, env, homedir }: DataDirFacts): string {
  const override = env.SELFHOST_DATA_DIR;
  if (override) return override;
  if (platform === "win32") {
    const appData = env.APPDATA ?? `${homedir}\\AppData\\Roaming`;
    return `${appData}\\${APP_DIR}\\daemon`;
  }
  if (platform === "darwin") return `${homedir}/Library/Application Support/${APP_DIR}/daemon`;
  const xdg = env.XDG_DATA_HOME ?? `${homedir}/.local/share`;
  return `${xdg}/selfhost-helper/daemon`;
}

/** File inside the data dir holding the one-time owner setup code while no owner exists (ADR-0008). */
export const OWNER_SETUP_CODE_FILE = "owner-setup-code";
