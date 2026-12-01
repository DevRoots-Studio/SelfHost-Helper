// Renders build/icon.svg to build/icon.png (1024 px) with Electron's own Chromium, so masks and
// filters come out exactly as a browser draws them. electron-builder makes the .ico and .icns
// from the PNG. Run: pnpm --filter @selfhost/client icon
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow } from "electron";

const here = path.dirname(fileURLToPath(import.meta.url));

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(here, "..", "build", "icon.svg"), "utf8");
  const win = new BrowserWindow({
    show: false,
    width: 1024,
    height: 1024,
    transparent: true,
    frame: false,
    useContentSize: true,
    webPreferences: { offscreen: true, zoomFactor: 1 },
  });
  const html = `<html><body style="margin:0;background:transparent">${svg.replace(
    "<svg ",
    '<svg width="1024" height="1024" ',
  )}</body></html>`;
  await win.loadURL(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  fs.writeFileSync(
    path.join(here, "..", "build", "icon.png"),
    image.resize({ width: 1024 }).toPNG(),
  );
  app.quit();
});
