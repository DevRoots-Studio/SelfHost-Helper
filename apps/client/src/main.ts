import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, nativeTheme, shell } from "electron";
import { createAppBroker } from "./broker/setup.js";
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

// ADR-0029: exactly one client instance; a second launch focuses the first.
if (!app.requestSingleInstanceLock()) {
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
  const { broker, handler, engine } = await createAppBroker();
  void startEngineIfNeeded(broker, engine);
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
): Promise<void> {
  if (process.env.SELFHOST_NO_ENGINE_START === "1" || !engine.canStart) return;
  const connections = broker.list();
  const remoteOnly = connections.length > 0 && connections.every((c) => c.kind === "remote");
  if (remoteOnly || (await broker.localRunning())) return;
  try {
    await engine.start();
  } catch (error) {
    // The start screen shows the engine as stopped and can try again with the reason.
    console.error(error instanceof Error ? error.message : error);
  }
}

app.on("window-all-closed", () => {
  // Tray + hide-on-close (v0 behaviour) arrive with the tray module; until then, quit.
  app.quit();
});
