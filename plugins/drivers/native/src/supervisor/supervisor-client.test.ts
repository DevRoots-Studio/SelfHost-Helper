import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { encodeMessage, PROTOCOL_VERSION } from "@selfhost/supervisor-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SupervisorClient } from "./supervisor-client.js";

afterEach(() => vi.restoreAllMocks());

describe("SupervisorClient", () => {
  it("survives its connection failing mid-write (no uncaught socket error)", async () => {
    // A stand-in supervisor that answers the handshake.
    const server = net.createServer((socket) => {
      socket.on("error", () => {});
      const lines = readline.createInterface({ input: socket });
      lines.on("error", () => {});
      lines.once("line", (line) => {
        const { reqId } = JSON.parse(line) as { reqId: string };
        socket.write(
          encodeMessage({
            type: "hello",
            reqId,
            protocolVersion: PROTOCOL_VERSION,
            supervisorVersion: "test",
            processes: [],
          }),
        );
      });
    });
    const name = `selfhost-client-test-${process.pid}`;
    const pipe =
      process.platform === "win32"
        ? `\\\\.\\pipe\\${name}`
        : path.join(os.tmpdir(), `${name}.sock`);
    await new Promise<void>((r) => server.listen(pipe, r));
    const connect = vi.spyOn(net, "connect");
    try {
      const client = await SupervisorClient.connect(pipe);
      expect(client.supervisorVersion).toBe("test");
      // The supervisor went away while a request was being written.
      const socket = connect.mock.results[0]!.value as net.Socket;
      socket.destroy(Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
      await client.closed;
      await expect(client.list()).rejects.toMatchObject({ code: "DISCONNECTED" });
      // Give a re-thrown error a turn to surface: Vitest fails the run on one.
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      server.close();
    }
  });
});
