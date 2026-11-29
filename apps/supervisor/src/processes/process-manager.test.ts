import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ProcessSpec, ProcessState } from "@selfhost/supervisor-protocol";
import { afterEach, describe, expect, it } from "vitest";
import type { LogLine } from "@selfhost/supervisor-protocol";
import { ProcessManager } from "./process-manager.js";

// Real child processes (node itself), so spawning, output capture and tree kills are exercised.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-pm-"));
const managers: ProcessManager[] = [];

afterEach(async () => {
  await Promise.all(managers.splice(0).map((m) => m.shutdown(0)));
});

function setup() {
  const states: ProcessState[] = [];
  const manager = new ProcessManager({ onState: (s) => states.push(s) });
  managers.push(manager);
  const waitFor = async (pred: (s: ProcessState) => boolean, ms = 10_000) => {
    for (let t = 0; t < ms; t += 50) {
      const hit = states.find(pred);
      if (hit) return hit;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out; states: ${JSON.stringify(states.map((s) => s.state))}`);
  };
  return { manager, states, waitFor };
}

let n = 0;
function spec(script: string, overrides: Partial<ProcessSpec> = {}): ProcessSpec {
  const id = `p${++n}`;
  return {
    id,
    command: process.execPath,
    args: ["-e", script],
    cwd: tmp,
    env: { ...process.env } as Record<string, string>,
    restartPolicy: "never",
    logDir: path.join(tmp, "logs", id),
    pty: false,
    ...overrides,
  };
}

const logLines = (s: ProcessSpec) =>
  fs
    .readdirSync(s.logDir)
    .flatMap((f) => fs.readFileSync(path.join(s.logDir, f), "utf8").trim().split("\n"))
    .map((l) => JSON.parse(l) as LogLine);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("ProcessManager", () => {
  it("runs a process to completion and records its output", async () => {
    const { manager, waitFor } = setup();
    const s = spec(`console.log("hi"); console.error("warn"); process.exit(0)`, {
      deploymentId: "dep-9",
    });
    manager.start(s);
    expect((await waitFor((x) => x.state === "running")).pid).toBeGreaterThan(0);
    expect(await waitFor((x) => x.state === "exited")).toMatchObject({ exitCode: 0, pid: null });
    const lines = logLines(s);
    expect(lines.filter((l) => l.stream !== "system").map((l) => [l.stream, l.text])).toEqual([
      ["stdout", "hi"],
      ["stderr", "warn"],
    ]);
    expect(lines.every((l) => l.deploymentId === "dep-9")).toBe(true);
    expect(lines.at(-1)?.text).toBe("Exited with code 0");
  });

  it("refuses to start an id that is already running", async () => {
    const { manager, waitFor } = setup();
    const s = spec("setInterval(() => {}, 1000)");
    manager.start(s);
    await waitFor((x) => x.state === "running");
    expect(() => manager.start(s)).toThrow(/already running/);
  });

  it("restarts a failing process under on-failure", async () => {
    const { manager, waitFor } = setup();
    const marker = path.join(tmp, `marker-${n + 1}`);
    // Fails the first time, succeeds the second.
    const s = spec(
      `const fs=require("fs");if(!fs.existsSync(${JSON.stringify(marker)})){fs.writeFileSync(${JSON.stringify(marker)},"");process.exit(3)}`,
      { restartPolicy: "on-failure" },
    );
    manager.start(s);
    const done = await waitFor((x) => x.state === "exited");
    expect(done).toMatchObject({ restarts: 1, exitCode: 0 });
    expect(logLines(s).map((l) => l.text)).toContain("Restarting in 1s");
  });

  it("reports a command that cannot start as crashed", async () => {
    const { manager, waitFor } = setup();
    const s = spec("", { command: path.join(tmp, "does-not-exist"), args: [] });
    manager.start(s);
    await waitFor((x) => x.state === "crashed");
    expect(logLines(s).some((l) => l.text.startsWith("Could not start:"))).toBe(true);
  });

  // On Windows, libuv puts children in a kill-on-close job, so a plain grandchild would die with its
  // parent anyway; a detached one escapes it, like a real app's helper processes can.
  it("stops the whole process tree", async () => {
    const { manager, waitFor } = setup();
    const pidFile = path.join(tmp, `grandchild-${n + 1}`);
    const s = spec(
      `const {spawn}=require("child_process");` +
        `const c=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore",detached:process.platform==="win32"});` +
        `require("fs").writeFileSync(${JSON.stringify(pidFile)},String(c.pid));` +
        `setInterval(()=>{},1000)`,
      { restartPolicy: "always" },
    );
    manager.start(s);
    await waitFor((x) => x.state === "running");
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const grandchild = Number(fs.readFileSync(pidFile, "utf8"));
    expect(alive(grandchild)).toBe(true);

    await manager.stop(s.id, 2000);
    expect(manager.get(s.id)?.state).toBe("exited");
    for (let i = 0; i < 40 && alive(grandchild); i++) await new Promise((r) => setTimeout(r, 50));
    expect(alive(grandchild)).toBe(false);
  });

  it("records a stop it asked for as stopped, even when the app exits with an error", async () => {
    const { manager, states, waitFor } = setup();
    // Exits 1 when told to stop, like many apps on SIGTERM and every app force-stopped on Windows.
    const s = spec(`process.on("SIGTERM",()=>process.exit(1));setInterval(()=>{},1000)`, {
      restartPolicy: "on-failure",
    });
    manager.start(s);
    await waitFor((x) => x.state === "running");
    await manager.stop(s.id, 2000);
    expect(manager.get(s.id)).toMatchObject({ state: "exited", exitCode: null, restarts: 0 });
    expect(states.some((x) => x.state === "crashed")).toBe(false);
    const system = logLines(s)
      .filter((l) => l.stream === "system")
      .map((l) => l.text);
    expect(system.at(-1)).toBe("Stopped");
    expect(system.some((t) => t.startsWith("Exited with code"))).toBe(false);
    await new Promise((r) => setTimeout(r, 1200)); // no restart comes later either
    expect(manager.get(s.id)).toMatchObject({ state: "exited", restarts: 0 });
  });

  it("stopping during a restart delay cancels the restart", async () => {
    const { manager, waitFor } = setup();
    const s = spec("process.exit(1)", { restartPolicy: "always" });
    manager.start(s);
    await waitFor((x) => x.state === "starting" && x.exitCode === 1);
    await manager.stop(s.id, 1000);
    await new Promise((r) => setTimeout(r, 1500));
    expect(manager.get(s.id)).toMatchObject({ state: "exited", restarts: 0 });
  });
});
