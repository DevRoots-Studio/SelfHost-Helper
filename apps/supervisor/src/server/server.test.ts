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
    expect(reply).toMatchObject({ type: "hello", reqId: "1", supervisorVersion: "9.9.9" });
  });

  it("rejects a mismatched protocol version", async () => {
    const [reply] = await exchange([{ type: "hello", reqId: "2", protocolVersion: 999 }]);
    expect(reply).toMatchObject({ type: "error", code: "PROTOCOL_MISMATCH" });
  });

  it("lists an empty process table", async () => {
    const [reply] = await exchange([{ type: "list", reqId: "3" }]);
    expect(reply).toMatchObject({ type: "list", processes: [] });
  });

  it("reports start as not implemented yet", async () => {
    const [reply] = await exchange([
      {
        type: "start",
        reqId: "4",
        spec: {
          id: "x",
          command: "node",
          args: [],
          cwd: ".",
          env: {},
          restartPolicy: "never",
          logDir: ".",
          pty: false,
        },
      },
    ]);
    expect(reply).toMatchObject({ type: "error", code: "NOT_IMPLEMENTED" });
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
