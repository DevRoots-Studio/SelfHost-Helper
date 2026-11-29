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

/** The built daemon in the monorepo; packaging will point at the bundled one instead. */
function daemonEntry(): string | undefined {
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
