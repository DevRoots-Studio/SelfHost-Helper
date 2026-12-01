/// <reference lib="dom" />
// Sandboxed preload (must be CommonJS). Exposes a minimal, typed bridge — no Node APIs, no tokens.
import { contextBridge, ipcRenderer } from "electron";

// Duplicated from ipc/channels.ts on purpose: sandboxed preloads cannot require local modules.
const BROKER_PORT = "broker:port";
const BROKER_PORT_MESSAGE = "selfhost:broker-port";
const PICK_FOLDER = "dialog:pick-folder";
const SET_THEME = "theme:set";
const INVITE_ARRIVED = "invite:arrived";
const TAKE_INVITE = "invite:take";
const UPDATES_STATE = "updates:state";
const UPDATES_CHECK = "updates:check";
const UPDATES_INSTALL = "updates:install";
const UPDATES_CHANGED = "updates:changed";

// MessagePorts cannot cross contextBridge; forward it to the page with window.postMessage.
ipcRenderer.on(BROKER_PORT, (event) => {
  window.postMessage(BROKER_PORT_MESSAGE, window.location.origin, event.ports);
});

contextBridge.exposeInMainWorld("selfhost", {
  platform: process.platform,
  /** Ask the main process for a broker port; it arrives as a window "message" event. */
  requestBrokerPort: () => ipcRenderer.send(BROKER_PORT),
  /** Native folder picker; resolves to the chosen path or null. */
  pickFolder: (): Promise<string | null> => ipcRenderer.invoke(PICK_FOLDER),
  /** Mirror the UI theme to native chrome: "light", "dark" or "system". */
  setTheme: (preference: string): void => ipcRenderer.send(SET_THEME, preference),
  /** The invite link that opened the app (a clicked selfhost://join link), once; else null. */
  takeInviteLink: (): Promise<string | null> => ipcRenderer.invoke(TAKE_INVITE),
  /** Called when a new invite link opened the app; take it with takeInviteLink. */
  onInviteLink: (listener: () => void): void => {
    ipcRenderer.on(INVITE_ARRIVED, () => listener());
  },
  updates: {
    /** The current update status. */
    state: (): Promise<unknown> => ipcRenderer.invoke(UPDATES_STATE),
    /** Check now; resolves with the status once the check finishes. */
    check: (): Promise<unknown> => ipcRenderer.invoke(UPDATES_CHECK),
    /** Restart into a downloaded update, or open the release page when it installs by hand. */
    install: (): void => ipcRenderer.send(UPDATES_INSTALL),
    /** Called with the new status whenever it changes. */
    onChange: (listener: (state: unknown) => void): void => {
      ipcRenderer.on(UPDATES_CHANGED, (_event, state: unknown) => listener(state));
    },
  },
});
