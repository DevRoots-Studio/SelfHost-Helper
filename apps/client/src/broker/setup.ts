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
import {
  defaultEngineHome,
  prepareEngineCopy,
  pruneEngineCopies,
  versionFolder,
} from "../engine/engine-copy.js";
import { EngineLauncher, EngineStartError, launchPlan } from "../engine/engine-launcher.js";
import { verifyEngine } from "../engine/integrity.js";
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
 * The engine an installed app runs: its own pinned Node and the daemon, shipped in the app
 * (`resources/selfhost`, see electron-builder.yml) and run from a copy for this version outside
 * the app's folder (ADR-0057), which {@link bundledEnginePrepare} makes. Undefined in development.
 */
export function bundledEngine():
  | { root: string; entry: string; node: string; source: string; home: string; version: string }
  | undefined {
  if (!app.isPackaged) return undefined;
  const home = defaultEngineHome({
    platform: process.platform,
    env: process.env,
    homedir: os.homedir(),
  });
  const version = versionFolder(app.getVersion());
  const root = path.join(home, version);
  return {
    root,
    entry: path.join(root, "daemon", "dist", "main.js"),
    node: path.join(root, process.platform === "win32" ? "node.exe" : "node"),
    source: path.join(process.resourcesPath, "selfhost"),
    home,
    version,
  };
}

/**
 * The release key's public half, built into installed apps by the stage script (ADR-0032). Empty
 * in builds made without it: the engine's files are then checked against an unsigned list.
 */
const RELEASE_PUBLIC_KEY = process.env.SELFHOST_RELEASE_PUBLIC_KEY ?? "";

/**
 * Copies the bundled engine for this version out of the app's folder unless it's there already,
 * checks its files, and removes older copies (installed apps only). Resolves with what's wrong.
 */
export function bundledEnginePrepare(): (() => Promise<string | undefined>) | undefined {
  const bundled = bundledEngine();
  if (!bundled) return undefined;
  return async () => {
    let result: Awaited<ReturnType<typeof prepareEngineCopy>>;
    try {
      result = await prepareEngineCopy({
        source: bundled.source,
        home: bundled.home,
        version: bundled.version,
        verify: async (root) => {
          const check = await verifyEngine(root, RELEASE_PUBLIC_KEY || undefined);
          return check.ok ? undefined : check.problem;
        },
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new EngineStartError(`Couldn't set up the engine in ${bundled.home}: ${reason}`);
    }
    if (!result.ok) return result.problem;
    try {
      await pruneEngineCopies(bundled.home, bundled.version);
    } catch {
      // Old copies only take space; the next start tries again.
    }
    return undefined;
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
export async function createAppBroker() {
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
      preparedEntry: bundledEngine() !== undefined,
    }),
    logFile: path.join(app.getPath("logs"), "engine.log"),
    probe: () => probe(),
    prepare: bundledEnginePrepare(),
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
  return { broker, handler, engine, localEndpoint };
}
