import os from "node:os";
import path from "node:path";
import { RPCHandler } from "@orpc/server/message-port";
import { createLocalDaemonClient, defaultLocalPipePath } from "@selfhost/client-sdk/node";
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
      if (target.kind !== "local") {
        throw new Error("Remote daemons arrive with TLS pinning (ADR-0010)");
      }
      return createLocalDaemonClient(
        target.endpoint,
        accessToken ? { headers: () => ({ authorization: `Bearer ${accessToken}` }) } : {},
      );
    },
    deviceInfo: { name: os.hostname(), platform: process.platform },
  });
  broker.init();
  const handler = new RPCHandler(createBrokerRouter(broker));
  return { broker, handler };
}
