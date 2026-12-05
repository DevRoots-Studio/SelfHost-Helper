import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import {
  PROTOCOL_VERSION,
  decodeSupervisorMessage,
  encodeMessage,
  type DaemonMessage,
  type SupervisorMessage,
} from "@selfhost/supervisor-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startSupervisorServer, type SupervisorServer } from "./server.js";

const unique = `selfhost-sup-test-${process.pid}-${Date.now()}`;
const pipePath =
  process.platform === "win32"
    ? `\\\\.\\pipe\\${unique}`
    : path.join(os.tmpdir(), `${unique}.sock`);

async function exchange(messages: DaemonMessage[]): Promise<SupervisorMessage[]> {
  const socket = net.connect(pipePath);
  const replies: SupervisorMessage[] = [];
  const lines = readline.createInterface({ input: socket });
  const done = new Promise<void>((resolve) => {
    lines.on("line", (line) => {
      replies.push(decodeSupervisorMessage(line));
      if (replies.length === messages.length) resolve();
    });
  });
  for (const m of messages) socket.write(encodeMessage(m));
  await done;
  socket.end();
  return replies;
}

describe("supervisor server", () => {
  let server: SupervisorServer;

  beforeAll(async () => {
    server = await startSupervisorServer(pipePath, "9.9.9");
  });

  afterAll(async () => {
    await server.close();
  });

  it("answers hello with its version and process table", async () => {
    const [reply] = await exchange([
      { type: "hello", reqId: "1", protocolVersion: PROTOCOL_VERSION },
    ]);
    expect(reply).toMatchObject({
      type: "hello",
      reqId: "1",
      supervisorVersion: "9.9.9",
      pid: process.pid,
    });
  });

  it("rejects a mismatched protocol version", async () => {
    const [reply] = await exchange([{ type: "hello", reqId: "2", protocolVersion: 999 }]);
    expect(reply).toMatchObject({ type: "error", code: "PROTOCOL_MISMATCH" });
  });

  it("lists an empty process table", async () => {
    const [reply] = await exchange([{ type: "list", reqId: "3" }]);
    expect(reply).toMatchObject({ type: "list", processes: [] });
  });

  it("starts a process, pushes its state changes and stops it", async () => {
    const socket = net.connect(pipePath);
    const received: SupervisorMessage[] = [];
    readline
      .createInterface({ input: socket })
      .on("line", (line) => received.push(decodeSupervisorMessage(line)));
    const waitFor = async (pred: (m: SupervisorMessage) => boolean) => {
      for (let i = 0; i < 200; i++) {
        const hit = received.find(pred);
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`Timed out; got ${JSON.stringify(received)}`);
    };
    const logDir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-sup-logs-"));
    const send = (m: DaemonMessage) => socket.write(encodeMessage(m));

    const spec = {
      id: "app",
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
      cwd: logDir,
      env: { ...process.env } as Record<string, string>,
      restartPolicy: "always" as const,
      logDir,
      pty: false,
    };
    send({ type: "start", reqId: "4", spec });
    expect(await waitFor((m) => "reqId" in m && m.reqId === "4")).toMatchObject({ type: "ok" });
    await waitFor((m) => m.type === "state" && m.process.state === "running");

    send({ type: "start", reqId: "5", spec });
    expect(await waitFor((m) => "reqId" in m && m.reqId === "5")).toMatchObject({
      type: "error",
      code: "ALREADY_RUNNING",
    });
    send({ type: "list", reqId: "6" });
    expect(await waitFor((m) => "reqId" in m && m.reqId === "6")).toMatchObject({
      processes: [{ id: "app", state: "running" }],
    });

    send({ type: "stop", reqId: "7", id: "app", graceMs: 1000 });
    expect(await waitFor((m) => "reqId" in m && m.reqId === "7")).toMatchObject({ type: "ok" });
    expect(received.some((m) => m.type === "state" && m.process.state === "exited")).toBe(true);

    send({ type: "stop", reqId: "8", id: "missing", graceMs: 0 });
    expect(await waitFor((m) => "reqId" in m && m.reqId === "8")).toMatchObject({
      type: "error",
      code: "NOT_FOUND",
    });
    socket.end();
    fs.rmSync(logDir, { recursive: true, force: true });
  });

  it("answers malformed input with an error instead of crashing", async () => {
    const socket = net.connect(pipePath);
    const lines = readline.createInterface({ input: socket });
    const reply = new Promise<string>((resolve) => lines.once("line", resolve));
    socket.write("not json\n");
    expect(decodeSupervisorMessage(await reply)).toMatchObject({ code: "BAD_MESSAGE" });
    socket.end();
  });
});

describe.skipIf(process.platform === "win32")("supervisor socket", () => {
  it("is owner-only, refuses a second supervisor, and is removed on close", async () => {
    const socketPath = path.join(os.tmpdir(), `${unique}-owner.sock`);
    const first = await startSupervisorServer(socketPath, "9.9.9");
    try {
      expect(fs.statSync(socketPath).mode & 0o777).toBe(0o600);
      await expect(startSupervisorServer(socketPath, "9.9.9")).rejects.toThrow(/already listening/);
      // No temporary bind folders are left next to it.
      const leftovers = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(".sv-"));
      expect(leftovers.filter((n) => fs.existsSync(path.join(os.tmpdir(), n, "s")))).toEqual([]);
    } finally {
      await first.close();
    }
    expect(fs.existsSync(socketPath)).toBe(false);
  });

  it("clears the socket a crashed supervisor left behind", async () => {
    const socketPath = path.join(os.tmpdir(), `${unique}-stale.sock`);
    const stale = net.createServer();
    await new Promise<void>((r) => stale.listen(socketPath, r));
    // Simulate a crash: the server goes away but its socket file stays.
    stale.removeAllListeners();
    await new Promise<void>((r) => stale.close(() => r()));
    if (!fs.existsSync(socketPath)) fs.writeFileSync(socketPath, "");
    const next = await startSupervisorServer(socketPath, "9.9.9");
    await next.close();
  });
});
