import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PIPE_SECRET_PATTERN, pipeSecretFile } from "@selfhost/contracts";

/**
 * This user's pipe secret on Windows (ADR-0054), made the first time any of the app, the CLI,
 * the engine or the supervisor asks for it. Undefined elsewhere: Unix sockets don't need one.
 *
 * Every program that reads it must agree on it, so it's created at most once: with `wx`, the
 * second of two programs starting together reads the first one's instead of writing its own.
 */
export function localPipeSecret({
  platform = process.platform,
  file = pipeSecretFile({ env: process.env, homedir: os.homedir() }),
}: { platform?: string; file?: string } = {}): string | undefined {
  if (platform !== "win32") return undefined;
  const read = () => {
    try {
      const value = fs.readFileSync(file, "utf8").trim();
      return PIPE_SECRET_PATTERN.test(value) ? value : undefined;
    } catch {
      return undefined;
    }
  };
  const existing = read();
  if (existing) return existing;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const secret = crypto.randomBytes(16).toString("hex");
  try {
    fs.writeFileSync(file, secret, { flag: "wx", mode: 0o600 });
    return secret;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    // Someone else made it a moment ago, or it's damaged: theirs if it's valid, else a new one.
    const theirs = read();
    if (theirs) return theirs;
    fs.writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  }
}
