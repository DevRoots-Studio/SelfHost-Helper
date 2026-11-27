import { execFile } from "node:child_process";

/**
 * Signal a process and all its descendants (08-execution "graceful stop").
 *
 * - Unix: children are spawned as process-group leaders, so the whole group is signalled.
 * - Windows: `taskkill /T` walks the tree. Without `/F` it only asks windowed apps to close; console
 *   apps refuse, in which case we report `false` so the caller can force straight away. (Job Objects
 *   with CTRL_BREAK come with the native addon.)
 *
 * Returns whether the signal was delivered.
 */
export function signalTree(pid: number, force: boolean): Promise<boolean> {
  if (process.platform === "win32") {
    const args = ["/PID", String(pid), "/T", ...(force ? ["/F"] : [])];
    return new Promise((resolve) => {
      execFile("taskkill", args, { windowsHide: true }, (error) => resolve(!error));
    });
  }
  try {
    process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
    return Promise.resolve(true);
  } catch {
    return Promise.resolve(false);
  }
}
