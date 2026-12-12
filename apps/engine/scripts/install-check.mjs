// Installs the compiled engine for real, as a user does, and uninstalls it again (ADR-0059):
// `selfhost install` copies it into place, registers the login start and starts it; the
// installed copy answers `selfhost status`; `selfhost uninstall` stops it and removes it and its
// login start. CI only: it changes this user's login items and PATH.
//
// SELFHOST_SMOKE_ENGINE=<path> checks another build of the engine instead, such as the Go one
// (ADR-0060), as the smoke test does.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.CI) {
  console.error("install-check installs the engine for this user; it only runs in CI (CI=true).");
  process.exit(1);
}

const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const built = process.env.SELFHOST_SMOKE_ENGINE
  ? path.resolve(process.env.SELFHOST_SMOKE_ENGINE)
  : path.join(engine, "bin", win ? "selfhost.exe" : "selfhost");
const installed = win
  ? path.join(process.env.LOCALAPPDATA, "Programs", "SelfHost Engine", "selfhost.exe")
  : path.join(os.homedir(), ".local", "bin", "selfhost");
/** Run the engine with a command; throws on a failing exit code, like a script would stop. */
const sh = (exe, ...args) => {
  console.log(`$ selfhost ${args.join(" ")}`);
  // A command that hangs fails here, with its output so far, rather than holding up CI.
  const r = spawnSync(exe, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120_000,
  });
  console.log(`${r.stdout ?? ""}${r.stderr ?? ""}`.trim());
  if (r.error) console.log(`(${r.error.message})`);
  if (r.status !== 0) throw new Error(`selfhost ${args.join(" ")} exited with ${r.status}`);
  return r.stdout;
};
const check = (ok, what) => {
  if (!ok) throw new Error(`Not so: ${what}`);
  console.log(`ok: ${what}`);
};
/** The login start's registration, as the OS sees it. */
const registered = () => {
  if (win) {
    try {
      execFileSync(
        "reg",
        [
          "query",
          "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run",
          "/v",
          "SelfHost Engine",
        ],
        { stdio: "ignore" },
      );
      return true;
    } catch {
      return false;
    }
  }
  const file =
    process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "LaunchAgents", "com.selfhosthelper.engine.plist")
      : path.join(os.homedir(), ".config", "systemd", "user", "selfhost-engine.service");
  return fs.existsSync(file);
};

sh(built, "install");
check(fs.existsSync(installed), `installed at ${installed}`);
check(/running/.test(sh(installed, "status")), "the installed engine answers");
// GitHub's Linux runners have no systemd user session; install says so and goes on.
if (process.platform !== "linux") check(registered(), "it starts at login");

sh(installed, "uninstall");
await new Promise((resolve) => setTimeout(resolve, 5000)); // Windows deletes it after it exits
check(!fs.existsSync(installed), "the executable is gone");
check(!registered(), "it no longer starts at login");
let answers;
try {
  answers = /running/.test(sh(built, "status"));
} catch {
  answers = false; // status exits non-zero when nothing answers
}
check(!answers, "the engine stopped");
