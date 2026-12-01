import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { RPCHandler } from "@orpc/server/message-port";
import {
  createLocalDaemonClient,
  createRemoteDaemonClient,
  defaultLocalPipePath,
} from "@selfhost/client-sdk/node";
import { app, safeStorage } from "electron";
import { EngineLauncher, launchPlan } from "../engine/engine-launcher.js";
import { Broker } from "./broker.js";
import { createBrokerRouter } from "./router.js";
import { ConnectionVault, type SecretBox } from "./vault.js";

/**
 * The OS keychain via Electron safeStorage. Linux's "basic_text" fallback is plain obfuscation,
 * so it counts as unavailable (tokens then stay in memory only).
 */
function keychainBox(): SecretBox {
  const weak =
    process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text";
  return {
    available: safeStorage.isEncryptionAvailable() && !weak,
    encrypt: (plain) => safeStorage.encryptString(plain).toString("base64"),
    decrypt: (cipher) => safeStorage.decryptString(Buffer.from(cipher, "base64")),
  };
}

const require = createRequire(import.meta.url);

/**
 * The engine shipped inside the installed app (`resources/selfhost`, see electron-builder.yml):
 * its own pinned Node and the daemon. Undefined in development.
 */
function bundledEngine(): { entry: string; node: string } | undefined {
  if (!app.isPackaged) return undefined;
  const root = path.join(process.resourcesPath, "selfhost");
  return {
    entry: path.join(root, "daemon", "dist", "main.js"),
    node: path.join(root, process.platform === "win32" ? "node.exe" : "node"),
  };
}

/** The built daemon: the bundled one in an installed app, else the monorepo's. */
function daemonEntry(): string | undefined {
  const bundled = bundledEngine();
  if (bundled) return bundled.entry;
  try {
    return path.join(
      path.dirname(require.resolve("@selfhost/daemon/package.json")),
      "dist",
      "main.js",
    );
  } catch {
    return undefined;
  }
}

/** Builds the broker and the oRPC handler serving it to renderers. Call after `app.whenReady()`. */
export function createAppBroker() {
  const defaultEndpoint = defaultLocalPipePath();
  const localEndpoint = process.env.SELFHOST_LOCAL_PIPE ?? defaultEndpoint;
  // Set below, once the broker exists: the launcher asks it whether the engine answers.
  let probe: () => Promise<boolean> = async () => false;
  const engine = new EngineLauncher({
    plan: launchPlan({
      env: process.env,
      localEndpoint,
      defaultEndpoint,
      daemonEntry: daemonEntry(),
      node: bundledEngine()?.node,
    }),
    logFile: path.join(app.getPath("logs"), "engine.log"),
    probe: () => probe(),
  });
  const broker = new Broker({
    vault: new ConnectionVault(
      path.join(app.getPath("userData"), "connections.json"),
      keychainBox(),
    ),
    localEndpoint,
    createClient: (target, accessToken) => {
      const auth = accessToken
        ? { headers: () => ({ authorization: `Bearer ${accessToken}` }) }
        : {};
      if (target.kind === "local") return createLocalDaemonClient(target.endpoint, auth);
      // Remote daemons: HTTPS that only talks to the key pinned when joining (ADR-0010).
      if (!target.fingerprint) throw new Error("This connection has no pinned key: join again");
      return createRemoteDaemonClient(target.endpoint, target.fingerprint, auth);
    },
    deviceInfo: { name: os.hostname(), platform: process.platform },
    engine,
  });
  probe = () => broker.localRunning();
  broker.init();
  const handler = new RPCHandler(createBrokerRouter(broker));
  return { broker, handler, engine };
}
