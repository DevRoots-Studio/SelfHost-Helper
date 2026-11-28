/**
 * Broker against a real daemon process (started from its build, never imported: the client must
 * not depend on daemon code).
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { createLocalDaemonClient } from "@selfhost/client-sdk/node";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Broker } from "./broker.js";
import { ConnectionVault, type SecretBox } from "./vault.js";

const require = createRequire(import.meta.url);
const daemonMain = path.join(
  path.dirname(require.resolve("@selfhost/daemon/package.json")),
  "dist",
  "main.js",
);

const box: SecretBox = {
  available: true,
  encrypt: (s) => Buffer.from(s).toString("base64"),
  decrypt: (s) => Buffer.from(s, "base64").toString(),
};

let counter = 0;

describe("broker with a real local daemon", () => {
  let dir: string;
  let endpoint: string;
  let daemon: ChildProcess | undefined;

  const makeBroker = () => {
    const broker = new Broker({
      vault: new ConnectionVault(path.join(dir, "client", "connections.json"), box),
      localEndpoint: endpoint,
      createClient: (target, token) =>
        createLocalDaemonClient(
          target.endpoint,
          token ? { headers: () => ({ authorization: `Bearer ${token}` }) } : {},
        ),
      deviceInfo: { name: "Test PC", platform: process.platform },
    });
    broker.init();
    return broker;
  };

  async function startDaemon(): Promise<void> {
    const child = spawn(process.execPath, [daemonMain], {
      env: {
        ...process.env,
        SELFHOST_DATA_DIR: path.join(dir, "daemon"),
        SELFHOST_LISTEN: `pipe:${endpoint}`,
        // Never share the real supervisor on this machine.
        SELFHOST_SUPERVISOR_PIPE: `${endpoint}-supervisor`,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    daemon = child;
    let log = "";
    await new Promise<void>((resolve, reject) => {
      const onData = (d: Buffer) => {
        log += d;
        if (log.includes("listening on")) resolve();
      };
      child.stdout!.on("data", onData);
      child.stderr!.on("data", onData);
      child.once("exit", (code) => reject(new Error(`daemon exited (${code}):\n${log}`)));
    });
  }

  async function stopDaemon(): Promise<void> {
    const child = daemon;
    daemon = undefined;
    if (!child || child.exitCode !== null) return;
    const exited = new Promise((r) => child.once("exit", r));
    child.kill();
    await exited;
  }

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-broker-"));
    const unique = `selfhost-broker-${process.pid}-${counter++}`;
    endpoint =
      process.platform === "win32"
        ? `\\\\.\\pipe\\${unique}`
        : path.join(os.tmpdir(), `${unique}.sock`);
    await startDaemon();
  }, 30_000);

  afterEach(async () => {
    await stopDaemon();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("claims the local daemon and calls it through the broker", async () => {
    const broker = makeBroker();
    expect(await broker.localStatus()).toMatchObject({ running: true, ownerClaimed: false });

    const connection = await broker.claimLocal({ displayName: "Ada" });
    expect(connection).toMatchObject({ kind: "local", state: "connected" });
    expect(await broker.localStatus()).toMatchObject({
      ownerClaimed: true,
      connectionId: connection.id,
    });

    const me = (await broker.call(connection.id, ["auth", "whoami"], undefined)) as {
      displayName: string;
      isOwner: boolean;
    };
    expect(me).toMatchObject({ displayName: "Ada", isOwner: true });
  });

  it("survives a client restart and a daemon restart", async () => {
    const first = makeBroker();
    const { id } = await first.claimLocal({ displayName: "Ada" });

    await stopDaemon();
    await startDaemon(); // daemon forgets every access token

    const second = makeBroker(); // client restart: only the saved refresh token remains
    const roles = (await second.call(id, ["roles", "list"], undefined)) as { name: string }[];
    expect(roles.map((r) => r.name)).toContain("Admin");
    // Restarts the daemon in the test itself, which takes seconds on slower CI machines.
  }, 30_000);

  it("reports an unreachable daemon without forgetting the connection", async () => {
    const broker = makeBroker();
    const { id } = await broker.claimLocal({ displayName: "Ada" });
    await stopDaemon();
    await expect(broker.call(id, ["roles", "list"], undefined)).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE",
    });
    expect(broker.list()[0]?.state).toBe("unreachable");
    expect(await broker.localStatus()).toMatchObject({ running: false, connectionId: id });
  });

  it("rejects procedures that are not in the contract", async () => {
    const broker = makeBroker();
    const { id } = await broker.claimLocal({ displayName: "Ada" });
    await expect(broker.call(id, ["auth", "constructor"], undefined)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("marks the connection unauthorized when this device is revoked", async () => {
    const broker = makeBroker();
    const { id, deviceId } = await broker.claimLocal({ displayName: "Ada" });
    await broker.call(id, ["devices", "revoke"], { id: deviceId });
    await expect(broker.call(id, ["auth", "whoami"], undefined)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(broker.list()[0]?.state).toBe("unauthorized");
  });
});
