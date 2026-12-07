import { describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  decodeDaemonMessage,
  decodeSupervisorMessage,
  encodeMessage,
  supervisorPipePath,
  type DaemonMessage,
} from "./messages.js";

describe("supervisor protocol", () => {
  it("round-trips a start request as one NDJSON line", () => {
    const msg: DaemonMessage = {
      type: "start",
      reqId: "r1",
      spec: {
        id: "svc-1#3",
        command: "node",
        args: ["server.js"],
        cwd: "/srv/app",
        env: { PORT: "3000" },
        restartPolicy: "on-failure",
        logDir: "/data/logs/svc-1",
        pty: false,
      },
    };
    const line = encodeMessage(msg);
    expect(line.endsWith("\n")).toBe(true);
    expect(line.indexOf("\n")).toBe(line.length - 1);
    expect(decodeDaemonMessage(line)).toEqual(msg);
  });

  it("decodes a hello reply with process snapshot", () => {
    const decoded = decodeSupervisorMessage(
      JSON.stringify({
        type: "hello",
        reqId: "r0",
        protocolVersion: PROTOCOL_VERSION,
        supervisorVersion: "1.0.0",
        processes: [
          {
            id: "a",
            pid: 42,
            state: "running",
            restarts: 0,
            startedAt: 1,
            exitCode: null,
          },
        ],
      }),
    );
    expect(decoded.type).toBe("hello");
  });

  it("builds per-user supervisor pipe paths", () => {
    expect(supervisorPipePath({ platform: "win32", username: "Abo Me", runtimeDir: "" })).toBe(
      "\\\\.\\pipe\\selfhost-supervisor-Abo_Me",
    );
    const secret = "0123456789abcdef0123456789abcdef";
    expect(supervisorPipePath({ platform: "win32", username: "abo", runtimeDir: "", secret })).toBe(
      `\\\\.\\pipe\\selfhost-supervisor-abo-${secret}`,
    );
    expect(supervisorPipePath({ platform: "linux", username: "abo", runtimeDir: "/run/u/" })).toBe(
      "/run/u/selfhost-supervisor-abo.sock",
    );
  });

  it("rejects unknown message types", () => {
    expect(() => decodeDaemonMessage(JSON.stringify({ type: "rm -rf", reqId: "x" }))).toThrow();
  });
});
