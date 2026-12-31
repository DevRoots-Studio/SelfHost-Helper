/**
 * Broker against a real daemon process (started from its build, never imported: the client must
 * not depend on daemon code).
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { Broker, workspaceLabel } from "@selfhost/client-sdk/broker-host";
import { createLocalDaemonClient, createRemoteDaemonClient } from "@selfhost/client-sdk/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SupervisorClient } from "@selfhost/driver-native";
import { EngineLauncher, launchPlan } from "../engine/engine-launcher.js";
import { ConnectionVault, type SecretBox } from "./vault.js";

const require = createRequire(import.meta.url);
const daemonMain = path.join(
  path.dirname(require.resolve("@selfhost/daemon/package.json")),
  "dist",
  "main.js",
);

const box: SecretBox = {
  available: async () => true,
  encrypt: async (s) => Buffer.from(s).toString("base64"),
  decrypt: async (s) => ({ plain: Buffer.from(s, "base64").toString(), reseal: false }),
};

let counter = 0;

/**
 * Stop the supervisor a test's engine started on `pipe`. It outlives its engine by design
 * (ADR-0013), so stopping the engine alone left one behind per test.
 */
async function stopSupervisor(pipe: string): Promise<void> {
  let pid: number | undefined;
  try {
    const client = await SupervisorClient.connect(pipe);
    pid = client.supervisorPid;
    client.close();
  } catch {
    return; // never started, or already gone
  }
  if (!pid) return;
  try {
    process.kill(pid);
  } catch {
    return;
  }
  for (let i = 0; i < 50; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

describe("broker with a real local daemon", () => {
  let dir: string;
  let endpoint: string;
  let daemon: ChildProcess | undefined;

  /** A client device: `name` gives it its own saved connections. */
  const makeBroker = async (name = "client", secrets: SecretBox = box) => {
    const broker = new Broker({
      vault: new ConnectionVault(path.join(dir, name, "connections.json"), secrets),
      localEndpoint: endpoint,
      createClient: (target, token) => {
        const auth = token ? { headers: () => ({ authorization: `Bearer ${token}` }) } : {};
        return target.kind === "local"
          ? createLocalDaemonClient(target.endpoint, auth)
          : createRemoteDaemonClient(target.endpoint, target.fingerprint!, auth);
      },
      deviceInfo: { name: "Test PC", platform: process.platform },
    });
    await broker.init();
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
    await stopSupervisor(`${endpoint}-supervisor`);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("claims the local daemon and calls it through the broker", async () => {
    const broker = await makeBroker();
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

  it("keeps the event stream open across a daemon restart, until the window lets go", async () => {
    const broker = await makeBroker();
    const { id } = await broker.claimLocal({ displayName: "Ada" });
    const window = new AbortController();
    const stream = broker.events(id, window.signal);

    expect((await stream.next()).value).toMatchObject({ type: "stream.connected" });
    await stopDaemon();
    await startDaemon();
    // Reopened on its own, with a fresh token (the restarted daemon forgot the old one).
    expect((await stream.next()).value).toMatchObject({ type: "stream.connected" });
    expect(broker.list().find((c) => c.id === id)?.state).toBe("connected");

    const ended = stream.next();
    window.abort();
    expect(await ended).toMatchObject({ done: true });
  }, 40_000);

  it("survives a client restart and a daemon restart", async () => {
    const first = await makeBroker();
    const { id } = await first.claimLocal({ displayName: "Ada" });

    await stopDaemon();
    await startDaemon(); // daemon forgets every access token

    const second = await makeBroker(); // client restart: only the saved refresh token remains
    const roles = (await second.call(id, ["roles", "list"], undefined)) as { name: string }[];
    expect(roles.map((r) => r.name)).toContain("Admin");
    // Restarts the daemon in the test itself, which takes seconds on slower CI machines.
  }, 30_000);

  it("signs in again on its own when the keychain can't open the saved token", async () => {
    const first = await makeBroker();
    const { id, deviceId } = await first.claimLocal({ displayName: "Ada" });

    // A new login session replaced the keychain's key: the saved token can't be read any more.
    const resetKeychain: SecretBox = {
      ...box,
      decrypt: () => {
        throw new Error("Error while decrypting the ciphertext provided to safeStorage");
      },
    };
    const second = await makeBroker("client", resetKeychain);
    expect(second.list()[0]?.state).toBe("unauthorized");
    const me = (await second.call(id, ["auth", "whoami"], undefined)) as { deviceId: string };
    // The same device, not a new one, and the connection works again.
    expect(me.deviceId).toBe(deviceId);
    expect(second.list()[0]).toMatchObject({ id, deviceId, state: "connected" });
    const stream = second.events(id, new AbortController().signal);
    expect((await stream.next()).value).toMatchObject({ type: "stream.connected" });
    await stream.return(undefined);
  });

  it("signs the owner back in when this app lost its saved connection", async () => {
    const first = await makeBroker("lost");
    await first.claimLocal({ displayName: "Ada" });

    // The connections file is gone (or was empty): the app knows nothing about the engine.
    fs.rmSync(path.join(dir, "lost", "connections.json"));
    const second = await makeBroker("lost");
    expect(second.list()).toEqual([]);
    expect((await second.localStatus()).ownerClaimed).toBe(true);
    await expect(second.claimLocal({ displayName: "Ada" })).rejects.toThrow(/already has an owner/);

    const back = await second.signInLocalOwner({});
    const me = (await second.call(back.id, ["auth", "whoami"], undefined)) as { isOwner: boolean };
    expect(me.isOwner).toBe(true);
    expect(second.list()).toEqual([expect.objectContaining({ id: back.id, state: "connected" })]);
  });

  it("keeps working across restarts without a keychain (tokens only in memory)", async () => {
    const noKeychain: SecretBox = { ...box, available: async () => false };
    const first = await makeBroker("client", noKeychain);
    const { id } = await first.claimLocal({ displayName: "Ada" });
    const second = await makeBroker("client", noKeychain);
    const roles = (await second.call(id, ["roles", "list"], undefined)) as { name: string }[];
    expect(roles.map((r) => r.name)).toContain("Admin");
  });

  it("reports an unreachable daemon without forgetting the connection", async () => {
    const broker = await makeBroker();
    const { id } = await broker.claimLocal({ displayName: "Ada" });
    await stopDaemon();
    await expect(broker.call(id, ["roles", "list"], undefined)).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE",
    });
    expect(broker.list()[0]?.state).toBe("unreachable");
    expect(await broker.localStatus()).toMatchObject({ running: false, connectionId: id });
  });

  it("rejects procedures that are not in the contract", async () => {
    const broker = await makeBroker();
    const { id } = await broker.claimLocal({ displayName: "Ada" });
    await expect(broker.call(id, ["auth", "constructor"], undefined)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("marks the connection unauthorized when this device is revoked", async () => {
    const broker = await makeBroker();
    const { id, deviceId } = await broker.claimLocal({ displayName: "Ada" });
    await broker.call(id, ["devices", "revoke"], { id: deviceId });
    await expect(broker.call(id, ["auth", "whoami"], undefined)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(broker.list()[0]?.state).toBe("unauthorized");
  });

  it("joins a workspace on another computer with an invite link", async () => {
    const owner = await makeBroker();
    const { id } = await owner.claimLocal({ displayName: "Ada" });
    const port = await freePort();
    await owner.call(id, ["remoteAccess", "update"], { enabled: true, host: "127.0.0.1", port });
    const { link } = (await owner.call(id, ["invites", "create"], { roleIds: [] })) as {
      link: string;
    };

    // Another device: nothing saved, only the link.
    const laptop = await makeBroker("laptop");
    await expect(laptop.join({ link: "hello", displayName: "Grace" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    // A link whose key isn't the daemon's: nothing is sent to it.
    const forged = link.replace(/fingerprint=[^&]+/, `fingerprint=SHA256%3A${"A".repeat(43)}%3D`);
    await expect(laptop.join({ link: forged, displayName: "Grace" })).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: expect.stringContaining("isn't the one that made this invite"),
    });

    const joined = await laptop.join({ link, displayName: "Grace" });
    // Named after the workspace (the engine's computer), not the address it was reached at.
    expect(joined).toMatchObject({
      kind: "remote",
      label: workspaceLabel(os.hostname()),
      state: "connected",
    });
    const me = (await laptop.call(joined.id, ["auth", "whoami"], undefined)) as {
      displayName: string;
      isOwner: boolean;
    };
    expect(me).toMatchObject({ displayName: "Grace", isOwner: false });

    // The laptop restarts: the saved connection still works, pinned as before.
    const restarted = await makeBroker("laptop");
    expect(restarted.list()).toMatchObject([{ id: joined.id, kind: "remote" }]);
    const again = (await restarted.call(joined.id, ["auth", "whoami"], undefined)) as {
      displayName: string;
    };
    expect(again.displayName).toBe("Grace");
    // The invite works once.
    await expect(laptop.join({ link, displayName: "Eve" })).rejects.toBeTruthy();

    // A connection saved before workspaces had names (labelled with the address) gets the name
    // on its next call.
    const vault = new ConnectionVault(path.join(dir, "laptop", "connections.json"), box);
    await vault.load();
    await vault.update(joined.id, { label: "127.0.0.1" });
    const older = await makeBroker("laptop");
    expect(older.list()[0]?.label).toBe("127.0.0.1");
    await older.call(joined.id, ["auth", "whoami"], undefined);
    await vi.waitFor(() => expect(older.list()[0]?.label).toBe(workspaceLabel(os.hostname())));

    // Named on this device: that name stays, across restarts and calls.
    expect(older.rename(joined.id, "Sam's server")).toMatchObject({ label: "Sam's server" });
    const renamed = await makeBroker("laptop");
    await renamed.call(joined.id, ["auth", "whoami"], undefined);
    await new Promise((r) => setTimeout(r, 300));
    expect(renamed.list()[0]?.label).toBe("Sam's server");
    expect(() => renamed.rename("nope", "x")).toThrow(/Unknown connection/);
  }, 30_000);
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

describe("broker starting the local engine (ADR-0014)", () => {
  let dir: string;
  let endpoint: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-start-"));
    const unique = `selfhost-start-${process.pid}-${counter++}`;
    endpoint =
      process.platform === "win32"
        ? `\\\\.\\pipe\\${unique}`
        : path.join(os.tmpdir(), `${unique}.sock`);
  });

  afterEach(async () => {
    // Stop only the engine this test started: its pid is in its data folder's lock file.
    const lock = path.join(dir, "daemon", "daemon.lock");
    if (fs.existsSync(lock)) {
      const pid = Number(fs.readFileSync(lock, "utf8").trim());
      try {
        process.kill(pid);
        for (let i = 0; i < 50 && fs.existsSync(lock); i++)
          await new Promise((r) => setTimeout(r, 100));
      } catch {
        // already gone
      }
    }
    await stopSupervisor(`${endpoint}-supervisor`);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("starts the built daemon, which then answers on the pipe", async () => {
    const engine: EngineLauncher = new EngineLauncher({
      plan: () =>
        launchPlan({
          env: {
            ...process.env,
            SELFHOST_DATA_DIR: path.join(dir, "daemon"),
            SELFHOST_SUPERVISOR_PIPE: `${endpoint}-supervisor`,
            SELFHOST_DAEMON_NODE: process.execPath,
          },
          localEndpoint: endpoint,
          defaultEndpoint: "not-this-one",
          daemonEntry: daemonMain,
        }),
      logFile: path.join(dir, "engine.log"),
      probe: (): Promise<boolean> => broker.localRunning(),
    });
    const broker = new Broker({
      vault: new ConnectionVault(path.join(dir, "client", "connections.json"), box),
      localEndpoint: endpoint,
      createClient: (target) => createLocalDaemonClient(target.endpoint),
      deviceInfo: { name: "Test PC", platform: process.platform },
      engine,
    });
    await broker.init();

    expect(await broker.localStatus()).toMatchObject({
      running: false,
      canStart: true,
      starting: false,
      canInstall: false,
      installing: false,
    });
    const status = await broker.startLocal();
    expect(status).toMatchObject({ running: true, ownerClaimed: false, starting: false });
    // Starting again is a no-op while it runs.
    await expect(broker.startLocal()).resolves.toMatchObject({ running: true });
  }, 60_000);

  it("refuses when this client can't start the engine", async () => {
    const broker = new Broker({
      vault: new ConnectionVault(path.join(dir, "client", "connections.json"), box),
      localEndpoint: endpoint,
      createClient: (target) => createLocalDaemonClient(target.endpoint),
      deviceInfo: { name: "Test PC", platform: process.platform },
    });
    await broker.init();
    expect(await broker.localStatus()).toMatchObject({ canStart: false });
    await expect(broker.startLocal()).rejects.toThrow(/can't start the engine/);
  });

  it("offers to install the engine when there's none, and says why an install failed", async () => {
    let installed = false;
    const install = vi.fn(async () => {
      throw new Error("Couldn't download the engine: offline");
    });
    const broker = new Broker({
      vault: new ConnectionVault(path.join(dir, "client", "connections.json"), box),
      localEndpoint: endpoint,
      createClient: (target) => createLocalDaemonClient(target.endpoint),
      deviceInfo: { name: "Test PC", platform: process.platform },
      engine: {
        get canStart() {
          return installed;
        },
        starting: false,
        start: async () => {},
      },
      installer: { canInstall: true, installing: false, install },
    });
    await broker.init();
    expect(await broker.localStatus()).toMatchObject({ canStart: false, canInstall: true });
    await expect(broker.installLocal()).rejects.toThrow(/offline/);
    installed = true;
    expect(await broker.localStatus()).toMatchObject({ canStart: true, canInstall: false });
  });
});
