import os from "node:os";
import path from "node:path";
import { RPCHandler } from "@orpc/server/message-port";
import {
  createLocalDaemonClient,
  createRemoteDaemonClient,
  defaultLocalPipePath,
} from "@selfhost/client-sdk/node";
import { app, safeStorage } from "electron";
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

/** Builds the broker and the oRPC handler serving it to renderers. Call after `app.whenReady()`. */
export function createAppBroker() {
  const broker = new Broker({
    vault: new ConnectionVault(
      path.join(app.getPath("userData"), "connections.json"),
      keychainBox(),
    ),
    localEndpoint: process.env.SELFHOST_LOCAL_PIPE ?? defaultLocalPipePath(),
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
  });
  broker.init();
  const handler = new RPCHandler(createBrokerRouter(broker));
  return { broker, handler };
}
