import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { RPCHandler } from "@orpc/server/message-port";
import {
  createLocalDaemonClient,
  createRemoteDaemonClient,
  defaultLocalPipePath,
  installLayout,
} from "@selfhost/client-sdk/node";
import { app, safeStorage } from "electron";
import { EngineInstaller } from "../engine/engine-install.js";
import { EngineLauncher, launchPlan } from "../engine/engine-launcher.js";
import { V0Bridge } from "../v0/v0-bridge.js";
import { V0ImportStore } from "../v0/v0-import-state.js";
import { Broker } from "./broker.js";
import { createBrokerRouter } from "./router.js";
import { ConnectionVault, KeychainUnavailable, type SecretBox } from "./vault.js";

/**
 * The OS keychain via Electron's async safeStorage (the sync calls are deprecated in Electron 45
 * and removed in 46; tokens sealed by them still open). Linux's "basic_text" fallback is plain
 * obfuscation, so it counts as unavailable (tokens then stay in memory only). Needs the app to be
 * ready.
 */
function keychainBox(): SecretBox {
  return {
    available: async () => {
      const weak =
        process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text";
      return !weak && (await safeStorage.isAsyncEncryptionAvailable());
    },
    encrypt: async (plain) => (await safeStorage.encryptStringAsync(plain)).toString("base64"),
    decrypt: async (cipher) => {
      try {
        const opened = await safeStorage.decryptStringAsync(Buffer.from(cipher, "base64"));
        return { plain: opened.result, reseal: opened.shouldReEncrypt };
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        if (/temporarily unavailable/i.test(text)) throw new KeychainUnavailable(text);
        throw error;
      }
    },
  };
}

const require = createRequire(import.meta.url);

/**
 * The engine an installed app uses: installed apart from it, for this user (ADR-0059). Undefined
 * in development, which runs the monorepo's daemon.
 */
export function installedEngine() {
  if (!app.isPackaged) return undefined;
  return installLayout({ platform: process.platform, env: process.env, homedir: os.homedir() });
}

/**
 * The release key's public half, built into installed apps by the stage script (ADR-0032): the
 * engine is only installed from a release list it signed. Empty in builds made without it.
 */
const RELEASE_PUBLIC_KEY = process.env.SELFHOST_RELEASE_PUBLIC_KEY ?? "";

/** The engine's launcher (its log is the engine's own, in an installed app). */
export function engineLauncher(
  localEndpoint: string,
  defaultEndpoint: string,
  probe: () => Promise<boolean>,
  installer?: EngineInstaller,
): EngineLauncher {
  const installed = installedEngine();
  return new EngineLauncher({
    plan: () =>
      launchPlan({
        env: process.env,
        localEndpoint,
        defaultEndpoint,
        engineExe: installed?.exe,
        daemonEntry: installed ? undefined : daemonEntry(),
      }),
    logFile: installed?.logFile ?? path.join(app.getPath("logs"), "engine.log"),
    probe,
    ...(installer && {
      beforeStart: async () => {
        if (await installer.updateIfStale(app.getVersion())) console.log("Updated the engine");
      },
    }),
  });
}

/** Installs the engine (installed apps only). */
export function engineInstaller(): EngineInstaller | undefined {
  const installed = installedEngine();
  if (!installed) return undefined;
  return new EngineInstaller({ releaseKey: RELEASE_PUBLIC_KEY, exe: installed.exe });
}

/** The monorepo's built daemon (development). */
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
export async function createAppBroker() {
  const defaultEndpoint = defaultLocalPipePath();
  const localEndpoint = process.env.SELFHOST_LOCAL_PIPE ?? defaultEndpoint;
  // Set below, once the broker exists: the launcher asks it whether the engine answers.
  let probe: () => Promise<boolean> = async () => false;
  const installer = engineInstaller();
  const engine = engineLauncher(localEndpoint, defaultEndpoint, () => probe(), installer);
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
    ...(installer ? { installer } : {}),
  });
  probe = () => broker.localRunning();
  await broker.init();
  const v0 = new V0Bridge({
    dir: app.getPath("userData"),
    store: new V0ImportStore(path.join(app.getPath("userData"), "v0-import.json")),
    // v0 encrypted with the sync safeStorage; the async one reads that too.
    decrypt: async (b64) =>
      (await safeStorage.decryptStringAsync(Buffer.from(b64, "base64"))).result,
    call: (connectionId, procedurePath, input) => broker.call(connectionId, procedurePath, input),
  });
  const handler = new RPCHandler(createBrokerRouter(broker, v0));
  return { broker, handler, engine, installer, localEndpoint };
}
