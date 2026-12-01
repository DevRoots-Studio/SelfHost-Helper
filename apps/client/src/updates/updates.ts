import fs from "node:fs";
import path from "node:path";
import { app, shell } from "electron";
import electronUpdater from "electron-updater";
import { installMode, releaseUrl, type InstallMode } from "./install-mode.js";

/** What the Updates row and the update toasts show. */
export type UpdateState =
  | { kind: "unsupported" }
  | { kind: "idle"; checkedAt: number | null }
  | { kind: "checking" }
  | { kind: "available"; version: string; mode: "auto" | "manual" }
  | { kind: "downloading"; version: string; percent: number }
  | { kind: "ready"; version: string }
  | { kind: "error"; message: string; checkedAt: number | null };

const FIRST_CHECK_MS = 10_000;
const CHECK_EVERY_MS = 6 * 60 * 60_000;

export interface Updater {
  state(): UpdateState;
  /** A check the person asked for; resolves with the state once it finishes. */
  check(): Promise<UpdateState>;
  install(): void;
  /** Check shortly after start and then every few hours. */
  start(): void;
  onChange(listener: (state: UpdateState) => void): void;
}

/** Nothing to do outside an installed build: there is no update feed to read. */
function unsupported(): Updater {
  const state: UpdateState = { kind: "unsupported" };
  return {
    state: () => state,
    check: async () => state,
    install: () => {},
    start: () => {},
    onChange: () => {},
  };
}

export function createUpdater(): Updater {
  if (!app.isPackaged) return unsupported();
  const { autoUpdater } = electronUpdater;
  const mode: InstallMode = installMode(process.platform, process.env);

  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.autoDownload = mode === "auto";
  autoUpdater.logger = fileLogger();

  let state: UpdateState = { kind: "idle", checkedAt: null };
  let running: Promise<UpdateState> | undefined;
  const listeners: ((state: UpdateState) => void)[] = [];
  const set = (next: UpdateState) => {
    state = next;
    for (const listener of listeners) listener(next);
  };

  autoUpdater.on("update-available", (info) => {
    set(
      mode === "auto"
        ? { kind: "downloading", version: info.version, percent: 0 }
        : { kind: "available", version: info.version, mode },
    );
  });
  autoUpdater.on("download-progress", (progress) => {
    if (state.kind !== "downloading") return;
    set({ ...state, percent: Math.min(100, Math.max(0, Math.round(progress.percent))) });
  });
  autoUpdater.on("update-downloaded", (info) => set({ kind: "ready", version: info.version }));
  // A download that fails partway: say so, and let the next check start over (otherwise the state
  // would stay "downloading" and every later check would return early).
  autoUpdater.on("error", (error) => {
    if (state.kind === "downloading") {
      set({ kind: "error", message: describe(error), checkedAt: Date.now() });
    }
  });

  const runCheck = async (): Promise<UpdateState> => {
    // Keep what we know while a version waits to be downloaded, downloads or waits for a restart.
    if (state.kind === "downloading" || state.kind === "ready" || state.kind === "available")
      return state;
    set({ kind: "checking" });
    try {
      await autoUpdater.checkForUpdates();
      // The events above already moved the state on when there's a newer version.
      if (state.kind === "checking") set({ kind: "idle", checkedAt: Date.now() });
    } catch (error) {
      set({ kind: "error", message: describe(error), checkedAt: Date.now() });
    }
    return state;
  };

  const check = (): Promise<UpdateState> => {
    // Ignore overlapping checks: whoever asks while one runs waits for that one.
    running ??= runCheck().finally(() => {
      running = undefined;
    });
    return running;
  };

  return {
    state: () => state,
    check,
    install() {
      if (state.kind === "ready") {
        autoUpdater.quitAndInstall();
      } else if (state.kind === "available") {
        const url = releaseUrl(state.version);
        if (url) void shell.openExternal(url);
      }
    },
    start() {
      setTimeout(() => void check(), FIRST_CHECK_MS).unref();
      setInterval(() => void check(), CHECK_EVERY_MS).unref();
    },
    onChange: (listener) => void listeners.push(listener),
  };
}

function describe(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // The first line is the reason; the rest is usually a dump of headers.
  return text.split("\n")[0]?.slice(0, 200) || "The update server didn't answer.";
}

/** Writes the updater's own messages to updates.log in the logs folder (it logs no tokens). */
function fileLogger() {
  const write = (level: string, message: unknown) => {
    try {
      const file = path.join(app.getPath("logs"), "updates.log");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const text = message instanceof Error ? message.message : String(message);
      fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${text}\n`);
    } catch {
      // Logging must never break updating.
    }
  };
  return {
    info: (m?: unknown) => write("info", m),
    warn: (m?: unknown) => write("warn", m),
    error: (m?: unknown) => write("error", m),
    debug: (m?: unknown) => write("debug", m),
  };
}
