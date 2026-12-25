/** Default configuration directory for the `selfhost` CLI. */
import os from "node:os";
import path from "node:path";

const APP_DIR = "SelfHost Helper";

export function defaultCliConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  homedir: string = os.homedir(),
): string {
  const override = env.SELFHOST_CLI_CONFIG_DIR?.trim();
  if (override) return override;
  if (platform === "win32") {
    const appData = env.APPDATA ?? path.join(homedir, "AppData", "Roaming");
    return path.join(appData, APP_DIR, "cli");
  }
  if (platform === "darwin") {
    return path.join(homedir, "Library", "Application Support", APP_DIR, "cli");
  }
  const xdg = env.XDG_CONFIG_HOME ?? path.join(homedir, ".config");
  return path.join(xdg, "selfhost-helper", "cli");
}
