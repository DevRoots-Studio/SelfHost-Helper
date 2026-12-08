import fs from "node:fs";
import net from "node:net";
import path from "node:path";

export const LOCK_FILE = "daemon.lock";

/**
 * Another engine already serves this data folder or pipe. Not a failure: the engine that's
 * wanted is running. The login agents (ADR-0055) restart the engine only when it fails, so this
 * one exits with code 0 instead of being restarted in a loop.
 */
export class EngineAlreadyRunningError extends Error {
  override readonly name = "EngineAlreadyRunningError";
}

/**
 * Create the data directory readable by this user only, and tighten one that others can read
 * (it holds the database, app logs and audit trail). Windows: the per-user profile's ACLs
 * already keep other accounts out.
 */
export function ensurePrivateDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform === "win32") return;
  const stat = fs.statSync(dir);
  if ((stat.mode & 0o077) !== 0 && stat.uid === process.getuid?.()) fs.chmodSync(dir, 0o700);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * One daemon per data directory (03-daemon, startup step 1). The lock file holds the owner's pid;
 * a lock left behind by a crashed daemon is taken over. Returns a release function.
 */
export function acquireDataDirLock(dataDir: string): () => void {
  const file = path.join(dataDir, LOCK_FILE);
  ensurePrivateDir(dataDir);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: "wx" });
      return () => {
        // Only remove the lock if it is still ours.
        const holder = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : undefined;
        if (holder === String(process.pid)) fs.rmSync(file, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const pid = Number(fs.readFileSync(file, "utf8").trim());
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isAlive(pid)) {
        throw new EngineAlreadyRunningError(
          `Another SelfHost Helper daemon (pid ${pid}) is already using ${dataDir}`,
          { cause: error },
        );
      }
      fs.rmSync(file, { force: true }); // stale: its owner is gone
    }
  }
  throw new Error(`Could not lock ${dataDir}`);
}

/** Whether something is accepting connections on a unix socket / named pipe. */
export function isListening(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}
