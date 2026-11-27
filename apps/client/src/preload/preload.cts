// Sandboxed preload (must be CommonJS). Exposes a minimal, typed bridge — no Node APIs, no tokens.
import { contextBridge, ipcRenderer } from "electron";

// Duplicated from ipc/channels.ts on purpose: sandboxed preloads cannot require local modules.
const LOCAL_DAEMON_HELLO = "local-daemon:hello";

contextBridge.exposeInMainWorld("selfhost", {
  platform: process.platform,
  localDaemon: {
    hello: () => ipcRenderer.invoke(LOCAL_DAEMON_HELLO),
  },
});
