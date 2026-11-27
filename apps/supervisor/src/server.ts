import fs from "node:fs";
import net from "node:net";
import readline from "node:readline";
import {
  PROTOCOL_VERSION,
  decodeDaemonMessage,
  encodeMessage,
  type DaemonMessage,
  type ProcessState,
  type SupervisorMessage,
} from "@selfhost/supervisor-protocol";

export interface SupervisorServer {
  close(): Promise<void>;
}

/**
 * Skeleton supervisor (ADR-0013): speaks the protocol and reports its (empty) process table.
 * Spawning/stopping processes arrives with the native driver.
 */
export async function startSupervisorServer(
  pipePath: string,
  version: string,
): Promise<SupervisorServer> {
  const processes = new Map<string, ProcessState>();

  const handle = (msg: DaemonMessage): SupervisorMessage | undefined => {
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
          processes: [...processes.values()],
        };
      case "list":
        return { type: "list", reqId: msg.reqId, processes: [...processes.values()] };
      case "start":
      case "stop":
        return {
          type: "error",
          reqId: msg.reqId,
          code: "NOT_IMPLEMENTED",
          message: "Process management arrives with the native driver",
        };
      case "stdin":
        return undefined;
    }
  };

  const server = net.createServer((socket) => {
    const lines = readline.createInterface({ input: socket });
    lines.on("line", (line) => {
      let reply: SupervisorMessage | undefined;
      try {
        reply = handle(decodeDaemonMessage(line));
      } catch {
        reply = { type: "error", reqId: "", code: "BAD_MESSAGE", message: "Malformed message" };
      }
      if (reply) socket.write(encodeMessage(reply));
    });
    socket.on("error", () => socket.destroy());
  });

  if (process.platform !== "win32" && fs.existsSync(pipePath)) fs.rmSync(pipePath);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(pipePath, () => resolve());
  });
  if (process.platform !== "win32") fs.chmodSync(pipePath, 0o600);

  return {
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
