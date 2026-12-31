import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme, shell } from "electron";
import { InviteLinkInbox } from "@selfhost/client-sdk/broker-host";
import { createLocalDaemonClient } from "@selfhost/client-sdk/node";
import { createAppBroker, installedEngine } from "./broker/setup.js";
import { retireBundledEngine } from "./engine/engine-install.js";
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
  inviteLinkFromArgs,
  registerProtocolClient,
  serveInviteLinks,
} from "./window/invite-links.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const devUrl = process.env.SELFHOST_UI_DEV_URL;

// Clicked selfhost://join links (ADR-0008): the page takes them from here.
const invites = new InviteLinkInbox();

// v1.0.0 started its engine at login (Windows) by running the app with this flag. The engine now
// starts itself (ADR-0059): remove that login item, with no window, and quit. Before the
// single-instance lock, so someone opening the app meanwhile still gets their window.
if (process.argv.includes("--start-engine")) {
  app.whenReady().then(
    () => retireLeftovers().finally(() => app.exit(0)),
    () => app.exit(1),
  );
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
  const { broker, handler, engine, installer, localEndpoint } = await createAppBroker();
  void startEngineIfNeeded(broker, engine, installer, localEndpoint);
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

type AppBroker = Awaited<ReturnType<typeof createAppBroker>>;

/**
 * Start the engine on this computer when the app opens (ADR-0014), unless this device only uses
 * workspaces on other computers. It runs detached, so it keeps going after the app quits. An
 * installed engine older than this app is asked to update itself (ADR-0059).
 * `SELFHOST_NO_ENGINE_START=1` turns this off; the start screen still offers a button.
 */
async function startEngineIfNeeded(
  broker: AppBroker["broker"],
  engine: AppBroker["engine"],
  installer: AppBroker["installer"],
  localEndpoint: string,
): Promise<void> {
  if (process.env.SELFHOST_NO_ENGINE_START === "1") return;
  const connections = broker.list();
  const remoteOnly = connections.length > 0 && connections.every((c) => c.kind === "remote");
  if (remoteOnly) return;
  try {
    if (engine.canStart) void retireLeftovers();
    if (await broker.localRunning()) {
      if (installer) {
        const hello = await createLocalDaemonClient(localEndpoint).system.hello();
        if (await installer.updateIfOlder(app.getVersion(), hello.daemonVersion)) {
          console.log(`Updated the engine from ${hello.daemonVersion}`);
        }
      }
      return;
    }
    if (engine.canStart) await engine.start();
  } catch (error) {
    // The start screen shows the engine as stopped and can try again with the reason.
    console.error(error instanceof Error ? error.message : error);
  }
}

/** What v1.0.0 left when it shipped the engine inside the app (installed apps only). */
async function retireLeftovers(): Promise<void> {
  if (!installedEngine()) return;
  try {
    await retireBundledEngine({
      platform: process.platform,
      env: process.env,
      homedir: os.homedir(),
    });
  } catch (error) {
    console.error("Couldn't remove the old engine's leftovers:", error);
  }
}

app.on("window-all-closed", () => {
  // Tray + hide-on-close (v0 behaviour) arrive with the tray module; until then, quit.
  app.quit();
});
