import fs from "node:fs";
import net from "node:net";
import readline from "node:readline";
import {
  PROTOCOL_VERSION,
  decodeDaemonMessage,
  encodeMessage,
  type DaemonMessage,
  type SupervisorMessage,
} from "@selfhost/supervisor-protocol";
import { ProcessError, ProcessManager } from "../processes/process-manager.js";

export interface SupervisorServer {
  readonly processes: ProcessManager;
  /** Stop listening. App processes keep running unless `stopApps` is set. */
  close(opts?: { stopApps?: boolean; graceMs?: number }): Promise<void>;
}

/**
 * The supervisor's protocol endpoint (ADR-0013). Requests get a reply with the same `reqId`;
 * process state changes are pushed to every connected daemon as `state` events.
 */
export async function startSupervisorServer(
  pipePath: string,
  version: string,
): Promise<SupervisorServer> {
  const sockets = new Set<net.Socket>();
  const send = (socket: net.Socket, message: SupervisorMessage) => {
    if (!socket.destroyed) socket.write(encodeMessage(message));
  };
  const processes = new ProcessManager({
    onState: (process) => {
      for (const socket of sockets) send(socket, { type: "state", process });
    },
  });

  const handle = async (msg: DaemonMessage): Promise<SupervisorMessage | undefined> => {
    switch (msg.type) {
      case "hello":
        if (msg.protocolVersion !== PROTOCOL_VERSION) {
          return {
            type: "error",
            reqId: msg.reqId,
            code: "PROTOCOL_MISMATCH",
            message: `Supervisor speaks protocol ${PROTOCOL_VERSION}, daemon sent ${msg.protocolVersion}`,
          };
        }
        return {
          type: "hello",
          reqId: msg.reqId,
          protocolVersion: PROTOCOL_VERSION,
          supervisorVersion: version,
          pid: process.pid,
          processes: processes.list(),
        };
      case "list":
        return { type: "list", reqId: msg.reqId, processes: processes.list() };
      case "start":
        processes.start(msg.spec);
        return { type: "ok", reqId: msg.reqId };
      case "stop":
        await processes.stop(msg.id, msg.graceMs);
        return { type: "ok", reqId: msg.reqId };
      case "stdin":
        processes.write(msg.id, msg.data);
        return undefined;
    }
  };

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    const lines = readline.createInterface({ input: socket });
    lines.on("line", (line) => {
      let msg: DaemonMessage;
      try {
        msg = decodeDaemonMessage(line);
      } catch {
        send(socket, {
          type: "error",
          reqId: "",
          code: "BAD_MESSAGE",
          message: "Malformed message",
        });
        return;
      }
      handle(msg).then(
        (reply) => reply && send(socket, reply),
        (error: unknown) => {
          if (!("reqId" in msg)) return;
          const code = error instanceof ProcessError ? error.code : "INTERNAL";
          const message = error instanceof Error ? error.message : String(error);
          send(socket, { type: "error", reqId: msg.reqId, code, message });
        },
      );
    });
  });

  if (process.platform !== "win32" && fs.existsSync(pipePath)) fs.rmSync(pipePath);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(pipePath, () => resolve());
  });
  if (process.platform !== "win32") fs.chmodSync(pipePath, 0o600);

  return {
    processes,
    close: async ({ stopApps = false, graceMs = 10_000 } = {}) => {
      if (stopApps) await processes.shutdown(graceMs);
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
