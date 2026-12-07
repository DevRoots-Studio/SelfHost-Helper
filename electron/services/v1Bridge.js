import { app, shell } from "electron";
import fs from "fs";
import path from "path";
import logger from "./logger.js";
import settingsService from "./settingsService.js";

/**
 * The bridge to SelfHost Helper V1 (ADR-0017, ADR-0056 in the V1 docs).
 *
 * V1 releases sit on the same GitHub releases as v0, but on their own update channel: `v1.yml`
 * (`v1-linux.yml` on Linux). v0's updater keeps reading `latest.yml`, which V1 releases fill with
 * v0's newest version, so v0 is never moved to V1 by surprise. This service looks for V1, and
 * when the person chooses to upgrade, it backs up v0's data and switches the updater to V1's
 * channel. V1 installs over v0 (same app id) and offers to bring v0's apps over.
 */

const REPO = "DevRoots-Studio/SelfHost-Helper";
const CHOICE_KEY = "v1BridgeChoice"; // "stay" | "upgrade"; unset until the person picks
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let v1Version = null;
let lastError = null;
let listener = null;

/** V1's channel file for this system. */
function channelFile() {
  if (process.platform === "darwin") return "v1-mac.yml";
  if (process.platform === "linux") return "v1-linux.yml";
  return "v1.yml";
}

/** The version in an electron-builder channel file (`version: 1.2.3`). */
export function parseChannelVersion(text) {
  const match = /^version:\s*['"]?([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)['"]?\s*$/m.exec(
    String(text ?? "")
  );
  return match ? match[1] : null;
}

/**
 * Whether this install can update itself. deb and rpm installs can't: their people download V1
 * from the release page instead.
 */
export function canSelfUpdate(platform = process.platform, env = process.env) {
  if (platform === "win32") return true;
  if (platform === "linux") return Boolean(env.APPIMAGE);
  return false;
}

/** Ask the Latest release whether it has V1 (no GitHub API: no rate limit). */
export async function checkForV1() {
  if (!app.isPackaged && !process.env.SELFHOST_BRIDGE_DEV) return getBridgeState();
  // Development only: SELFHOST_BRIDGE_FEED serves the channel file from elsewhere (a local test).
  const base =
    (!app.isPackaged && process.env.SELFHOST_BRIDGE_FEED) ||
    `https://github.com/${REPO}/releases/latest/download`;
  const url = `${base}/${channelFile()}`;
  try {
    const res = await fetch(url, { redirect: "follow" });
    if (res.status === 404) {
      v1Version = null; // no V1 release yet
    } else if (!res.ok) {
      throw new Error(`GitHub answered ${res.status}`);
    } else {
      v1Version = parseChannelVersion(await res.text());
    }
    lastError = null;
  } catch (err) {
    lastError = err?.message || String(err);
    logger.warn("[V1Bridge] Couldn't check for V1:", lastError);
  }
  const state = await getBridgeState();
  listener?.(state);
  return state;
}

export async function getBridgeState() {
  const stored = await settingsService.get(CHOICE_KEY);
  const choice = stored === "stay" || stored === "upgrade" ? stored : null;
  return {
    v1Version,
    choice,
    canSelfUpdate: canSelfUpdate(),
    releaseUrl: v1Version ? `https://github.com/${REPO}/releases/tag/v${v1Version}` : null,
    error: lastError,
  };
}

/** Copy v0's data (apps, groups, settings) into a dated folder next to it. */
export function backUpV0Data(userData = app.getPath("userData"), now = new Date()) {
  const stamp = now.toISOString().replace(/[:.]/g, "-");
  const dir = path.join(userData, `v0-backup-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const copied = [];
  for (const name of ["data.json", "settings.json", "projects.sqlite"]) {
    const from = path.join(userData, name);
    if (fs.existsSync(from)) {
      fs.copyFileSync(from, path.join(dir, name));
      copied.push(name);
    }
  }
  logger.info(`[V1Bridge] Backed up ${copied.join(", ") || "nothing"} to ${dir}`);
  return { dir, copied };
}

/** Stay on v0: the updater keeps offering v0 releases only. */
export async function stayOnV0() {
  await settingsService.set(CHOICE_KEY, "stay");
  return getBridgeState();
}

/**
 * Upgrade: back up v0's data, then let the updater fetch V1. Self-updating installs download it
 * through the usual update flow (the Updates screen shows progress and "Restart"); deb and rpm
 * installs open the release page.
 */
export async function upgradeToV1({ switchUpdaterToV1 }) {
  const backup = backUpV0Data();
  await settingsService.set(CHOICE_KEY, "upgrade");
  if (!canSelfUpdate()) {
    const state = await getBridgeState();
    if (state.releaseUrl) await shell.openExternal(state.releaseUrl);
    return { ...state, backup: backup.dir, downloading: false };
  }
  await switchUpdaterToV1();
  return { ...(await getBridgeState()), backup: backup.dir, downloading: true };
}

/** Look for V1 shortly after start and every few hours; `onChange` gets each new state. */
export function startV1Bridge(onChange) {
  listener = onChange;
  setTimeout(() => void checkForV1(), 15 * 1000);
  setInterval(() => void checkForV1(), CHECK_EVERY_MS);
}
