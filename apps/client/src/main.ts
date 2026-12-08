import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme, shell } from "electron";
import { createLocalDaemonClient, defaultLocalPipePath } from "@selfhost/client-sdk/node";
import { bundledEngine, bundledEnginePrepare, createAppBroker } from "./broker/setup.js";
import { EngineLauncher, launchPlan } from "./engine/engine-launcher.js";
import { swapOlderEngine } from "./engine/engine-swap.js";
import { START_ENGINE_FLAG, pipeAnswers, registerLoginAgent } from "./engine/login-agent.js";
import { serveBrokerPorts } from "./ipc/broker-port.js";
import { serveFolderPicker } from "./ipc/folder-picker.js";
import { serveUpdates } from "./ipc/updates.js";
import { createUpdater } from "./updates/updates.js";
import { TITLEBAR_HEIGHT, serveTheme, titleBarOverlay } from "./ipc/theme.js";
import { installAppMenu } from "./window/app-menu.js";
import { lockPermissions } from "./window/permissions.js";
import { APP_ORIGIN, registerAppScheme, serveClientUi } from "./window/app-protocol.js";
import { IPC } from "./ipc/channels.js";
import {
  InviteLinkInbox,
  inviteLinkFromArgs,
  registerProtocolClient,
  serveInviteLinks,
} from "./window/invite-links.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const devUrl = process.env.SELFHOST_UI_DEV_URL;

// Clicked selfhost://join links (ADR-0008): the page takes them from here.
const invites = new InviteLinkInbox();

// ADR-0055: at login (Windows), the app only starts the engine and quits, with no window. Before
// the single-instance lock, so someone opening the app meanwhile still gets their window.
if (process.argv.includes(START_ENGINE_FLAG)) {
  app.whenReady().then(startEngineAtLogin, () => app.exit(1));
}
// ADR-0029: exactly one client instance; a second launch focuses the first.
else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerAppScheme();
  // Windows/Linux: a link clicked while the app runs starts a second instance with the URL.
  app.on("second-instance", (_event, argv) => {
    invites.offer(inviteLinkFromArgs(argv));
    focusMainWindow();
  });
  // macOS delivers links as an event, also the one that launched the app (so before ready).
  app.on("open-url", (event, url) => {
    event.preventDefault();
    invites.offer(url);
    focusMainWindow();
  });
  // Windows/Linux: the link that launched the app is an argument.
  invites.offer(inviteLinkFromArgs(process.argv));
  app.whenReady().then(start, (error: unknown) => {
    console.error(error);
    app.quit();
  });
}

let mainWindow: BrowserWindow | undefined;

function focusMainWindow(): void {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function clientUiRoot(): string {
  // Installed: copied next to the app (electron-builder.yml). Development: the built package.
  if (app.isPackaged) return path.join(process.resourcesPath, "ui");
  return path.join(
    path.dirname(require.resolve("@selfhost/client-ui/package.json")),
    "dist",
    "client",
  );
}

async function start(): Promise<void> {
  if (!devUrl) serveClientUi(clientUiRoot());
  const allowedOrigin = devUrl ? new URL(devUrl).origin : APP_ORIGIN;
  lockPermissions(allowedOrigin);

  // The main process owns every daemon connection; the renderer gets a port to the broker.
  const { broker, handler, engine, localEndpoint } = await createAppBroker();
  void startEngineIfNeeded(broker, engine, localEndpoint);
  const isOurWindow = (sender: Electron.WebContents, origin: string) =>
    sender === mainWindow?.webContents && origin === allowedOrigin;
  serveBrokerPorts(handler, isOurWindow);
  serveFolderPicker(isOurWindow);
  const updater = createUpdater();
  serveUpdates(updater, isOurWindow, () => mainWindow?.webContents);
  serveTheme(isOurWindow);
  serveInviteLinks(invites, isOurWindow);
  invites.onOffer(() => mainWindow?.webContents.send(IPC.inviteLink));
  registerProtocolClient();
  installAppMenu();

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 860,
    minHeight: 560,
    title: "SelfHost Helper",
    show: false,
    // Frameless with native window controls drawn over our own title bar (ADR-0035).
    titleBarStyle: "hidden",
    ...(process.platform === "darwin"
      ? { trafficLightPosition: { x: 14, y: (TITLEBAR_HEIGHT - 16) / 2 } }
      : { titleBarOverlay: titleBarOverlay() }),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#fdfdfd",
    webPreferences: {
      preload: path.join(here, "preload", "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });

  // Lock navigation to the UI origin; external links open in the system browser.
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== allowedOrigin) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Apps on this computer are served over plain http (127.0.0.1:PORT), so allow both.
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => (mainWindow = undefined));

  await mainWindow.loadURL(devUrl ?? `${APP_ORIGIN}/`);
  updater.start();
}

/**
 * Start the engine on this computer when the app opens (ADR-0014), unless this device only uses
 * workspaces on other computers. It runs detached, so it keeps going after the app quits.
 * `SELFHOST_NO_ENGINE_START=1` turns this off; the start screen still offers a button.
 */
async function startEngineIfNeeded(
  broker: Awaited<ReturnType<typeof createAppBroker>>["broker"],
  engine: Awaited<ReturnType<typeof createAppBroker>>["engine"],
  localEndpoint: string,
): Promise<void> {
  if (process.env.SELFHOST_NO_ENGINE_START === "1" || !engine.canStart) return;
  const connections = broker.list();
  const remoteOnly = connections.length > 0 && connections.every((c) => c.kind === "remote");
  if (remoteOnly) return;
  try {
    // The copy the login agent starts must exist first (ADR-0057), also while an engine runs.
    await engine.prepare();
    // This device runs its own engine: it starts at login from now on (ADR-0014, ADR-0055).
    void ensureLoginAgent().catch((error: unknown) =>
      console.error("Couldn't register the engine to start at login:", error),
    );
    if (await broker.localRunning()) {
      // After an update the engine from before keeps running: swap it (ADR-0058).
      if (bundledEngine()) await swapAfterUpdate(localEndpoint, broker, engine);
      return;
    }
    await engine.start();
  } catch (error) {
    // The start screen shows the engine as stopped and can try again with the reason.
    console.error(error instanceof Error ? error.message : error);
  }
}

/** Stop an engine older than this app's and start the new one; apps keep running (ADR-0058). */
async function swapAfterUpdate(
  endpoint: string,
  broker: Awaited<ReturnType<typeof createAppBroker>>["broker"],
  engine: Awaited<ReturnType<typeof createAppBroker>>["engine"],
): Promise<void> {
  const client = createLocalDaemonClient(endpoint);
  const result = await swapOlderEngine({
    appVersion: app.getVersion(),
    hello: () => client.system.hello(),
    shutdown: () => client.system.shutdown(),
    running: () => broker.localRunning(),
    start: () => engine.start(),
  });
  if (result.swapped) console.log(`Swapped the engine from ${result.from} for ${app.getVersion()}`);
  else if (result.reason === "too-old-to-ask") {
    console.log("The running engine can't be asked to stop; the new one starts at the next login.");
  }
}

/**
 * Register this user's login agent for the bundled engine (installed apps only). Idempotent, so
 * an update that moved the engine brings it up to date. `SELFHOST_NO_LOGIN_AGENT=1` skips it.
 */
async function ensureLoginAgent(): Promise<void> {
  const bundled = bundledEngine();
  if (!bundled || process.env.SELFHOST_NO_LOGIN_AGENT === "1") return;
  const result = await registerLoginAgent({
    platform: process.platform,
    home: os.homedir(),
    engine: {
      node: bundled.node,
      entry: bundled.entry,
      logFile: path.join(app.getPath("logs"), "engine.log"),
      pathEnv: process.env.PATH ?? "",
    },
    setWindowsLoginItem: (args) =>
      app.setLoginItemSettings({
        openAtLogin: true,
        path: process.execPath,
        args: [...args],
        name: "SelfHost Helper engine",
      }),
  });
  if (!result.registered) console.log(`The engine won't start at login: ${result.reason}`);
}

/** `--start-engine` (the Windows login item): start the engine if it isn't running, then quit. */
async function startEngineAtLogin(): Promise<void> {
  const endpoint = defaultLocalPipePath();
  const bundled = bundledEngine();
  const engine = new EngineLauncher({
    plan: launchPlan({
      env: process.env,
      localEndpoint: endpoint,
      defaultEndpoint: endpoint,
      daemonEntry: bundled?.entry,
      node: bundled?.node,
      preparedEntry: bundled !== undefined,
    }),
    logFile: path.join(app.getPath("logs"), "engine.log"),
    probe: () => pipeAnswers(endpoint),
    prepare: bundledEnginePrepare(),
  });
  try {
    await engine.start();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
  }
  app.exit(0);
}

app.on("window-all-closed", () => {
  // Tray + hide-on-close (v0 behaviour) arrive with the tray module; until then, quit.
  app.quit();
});
