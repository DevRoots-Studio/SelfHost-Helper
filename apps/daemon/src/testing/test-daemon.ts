/** Test-only helper: a real daemon on a unique pipe/socket or TCP port with a throwaway data dir. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDaemonClient, type DaemonClient } from "@selfhost/client-sdk";
import { createLocalDaemonClient } from "@selfhost/client-sdk/node";
import { createDaemonApp, listen } from "../core/bootstrap.js";
import type { DaemonConfig } from "../core/config.js";
import { SupervisorLink } from "../modules/projects/runtime/supervisor-link.js";

export interface TestDaemon {
  app: NestFastifyApplication;
  config: DaemonConfig;
  /** A client on the daemon's transport, optionally with a bearer token. */
  client(accessToken?: string): DaemonClient;
  close(): Promise<void>;
}

let counter = 0;

export async function startTestDaemon(transport: "pipe" | "tcp"): Promise<TestDaemon> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-daemon-test-"));
  const unique = `selfhost-test-${process.pid}-${Date.now()}-${counter++}`;
  const config: DaemonConfig = {
    dataDir,
    database: { dialect: "sqlite", file: ":memory:" },
    listen:
      transport === "tcp"
        ? { kind: "tcp", host: "127.0.0.1", port: 0 }
        : {
            kind: "pipe",
            path:
              process.platform === "win32"
                ? `\\\\.\\pipe\\${unique}`
                : path.join(os.tmpdir(), `${unique}.sock`),
          },
    // Keep test keys out of the developer's real keychain.
    secretStore: "file",
    // Probing the real machine's tools would slow every test; tests that need it ask.
    probeToolsAtStart: false,
    // Each test daemon gets its own supervisor, stopped again on close.
    supervisorPipe:
      process.platform === "win32"
        ? `\\\\.\\pipe\\${unique}-supervisor`
        : path.join(os.tmpdir(), `${unique}-supervisor.sock`),
  };
  const app = await createDaemonApp(config);
  const where = await listen(app, config.listen);
  const headers = (token?: string) =>
    token ? { headers: () => ({ authorization: `Bearer ${token}` }) } : {};

  return {
    app,
    config,
    client: (token) =>
      transport === "tcp"
        ? createDaemonClient({ url: where, ...headers(token) })
        : createLocalDaemonClient(where, headers(token)),
    async close() {
      await app.get(SupervisorLink).terminate();
      await app.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
