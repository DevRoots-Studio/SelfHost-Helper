import type { InstallLayout } from "./layout.js";
import type { Run } from "./login.js";

/**
 * Windows only: the install folder on the user's PATH (so `selfhost` works in a new terminal),
 * and an entry in Settings → Apps, whose Uninstall runs `selfhost.exe uninstall`.
 */

export const UNINSTALL_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\SelfHostEngine";

/**
 * PowerShell that adds (or removes) `$env:SELFHOST_INSTALL_DIR` in the user's PATH. .NET's
 * SetEnvironmentVariable keeps the value's type and tells open programs it changed; the folder
 * comes in through the environment, so it needs no quoting.
 */
export function userPathScript(add: boolean): string {
  const keep = `($p -split ';') | Where-Object { $_ -and ($_.TrimEnd('\\') -ne $d.TrimEnd('\\')) }`;
  const parts = add ? `@(${keep}) + $d` : `@(${keep})`;
  return [
    "$d = $env:SELFHOST_INSTALL_DIR",
    "$p = [Environment]::GetEnvironmentVariable('Path', 'User')",
    "if ($null -eq $p) { $p = '' }",
    `[Environment]::SetEnvironmentVariable('Path', (${parts}) -join ';', 'User')`,
  ].join("; ");
}

export type RunWithEnv = (
  command: string,
  args: readonly string[],
  env: Record<string, string>,
) => Promise<void>;

export async function setUserPath(dir: string, add: boolean, exec: RunWithEnv): Promise<void> {
  await exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", userPathScript(add)], {
    SELFHOST_INSTALL_DIR: dir,
  });
}

/** The values of the Settings → Apps entry. */
export function uninstallEntry(
  layout: InstallLayout,
  version: string,
): [name: string, type: string, data: string][] {
  return [
    ["DisplayName", "REG_SZ", "SelfHost Engine"],
    ["DisplayVersion", "REG_SZ", version],
    ["Publisher", "REG_SZ", "DevRoots Studio"],
    ["DisplayIcon", "REG_SZ", layout.exe],
    ["InstallLocation", "REG_SZ", layout.dir],
    ["UninstallString", "REG_SZ", `"${layout.exe}" uninstall`],
    ["NoModify", "REG_DWORD", "1"],
    ["NoRepair", "REG_DWORD", "1"],
  ];
}

export async function addUninstallEntry(
  layout: InstallLayout,
  version: string,
  exec: Run,
): Promise<void> {
  for (const [name, type, data] of uninstallEntry(layout, version)) {
    await exec("reg", ["add", UNINSTALL_KEY, "/v", name, "/t", type, "/d", data, "/f"]);
  }
}

export async function removeUninstallEntry(exec: Run): Promise<void> {
  await exec("reg", ["delete", UNINSTALL_KEY, "/f"]).catch(() => {});
}
