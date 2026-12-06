import fs from "node:fs";
import net from "node:net";
import path from "node:path";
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
    // readline re-throws the socket's errors unless it has its own listener, which would crash
    // the supervisor (and stop every app) when the engine hangs up mid-write.
    lines.on("error", () => {});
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

  if (process.platform === "win32") {
    // Named pipes vanish with their owner; a live one makes listen fail with EADDRINUSE.
    await listenOn(server, pipePath);
  } else {
    if (fs.existsSync(pipePath)) {
      // Never take over a socket another supervisor still serves; only clear a crashed one's.
      if (await isListening(pipePath)) {
        throw new Error(`Another supervisor is already listening on ${pipePath}`);
      }
      fs.rmSync(pipePath);
    }
    await listenOwnerOnly(server, pipePath);
  }

  return {
    processes,
    close: async ({ stopApps = false, graceMs = 10_000 } = {}) => {
      if (stopApps) await processes.shutdown(graceMs);
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function listenOn(server: net.Server, where: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(where, () => {
      server.off("error", reject);
      resolve();
    });
  });
}

function isListening(socketPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath);
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

/**
 * Listen on a unix socket only this user can connect to, with no moment where anyone else could:
 * whoever connects can start processes as this user. Bound inside a fresh owner-only folder next
 * to its path, made owner-only, then moved into place (as the daemon does; not by narrowing the
 * process-wide umask).
 */
async function listenOwnerOnly(server: net.Server, socketPath: string): Promise<void> {
  const dir = fs.mkdtempSync(path.join(path.dirname(socketPath), ".sv-")); // created 0700
  const bound = path.join(dir, "s");
  try {
    await listenOn(server, bound);
    fs.chmodSync(bound, 0o600);
    fs.renameSync(bound, socketPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // The server only unlinks the path it was bound to; remove the moved socket on close, unless
  // it has since been replaced.
  const { ino } = fs.statSync(socketPath);
  server.once("close", () => {
    try {
      if (fs.statSync(socketPath).ino === ino) fs.rmSync(socketPath);
    } catch {
      // already gone
    }
  });
}
