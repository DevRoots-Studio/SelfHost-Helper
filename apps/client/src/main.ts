import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, ipcMain, shell } from "electron";
import { createLocalDaemonClient } from "@selfhost/client-sdk/node";
import { APP_ORIGIN, registerAppScheme, serveClientUi } from "./window/app-protocol.js";
import { IPC } from "./ipc/channels.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const devUrl = process.env.SELFHOST_UI_DEV_URL;

// ADR-0029: exactly one client instance; a second launch focuses the first.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  registerAppScheme();
  app.on("second-instance", () => focusMainWindow());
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
  // Development/monorepo: the built @selfhost/client-ui package. Packaging adds a resources path later.
  return path.join(
    path.dirname(require.resolve("@selfhost/client-ui/package.json")),
    "dist",
    "client",
  );
}

function registerIpc(): void {
  // The main process owns daemon connections; the renderer only asks (04-client).
  ipcMain.handle(IPC.localDaemonHello, async () => {
    try {
      return { ok: true as const, hello: await createLocalDaemonClient().system.hello() };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

async function start(): Promise<void> {
  registerIpc();
  if (!devUrl) serveClientUi(clientUiRoot());

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    title: "SelfHost Helper",
    show: false,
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
  const allowedOrigin = devUrl ? new URL(devUrl).origin : APP_ORIGIN;
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== allowedOrigin) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("closed", () => (mainWindow = undefined));

  await mainWindow.loadURL(devUrl ?? `${APP_ORIGIN}/`);
}

app.on("window-all-closed", () => {
  // Tray + hide-on-close (v0 behaviour) arrive with the tray module; until then, quit.
  app.quit();
});
