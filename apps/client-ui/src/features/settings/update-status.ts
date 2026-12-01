import { relativeTime } from "../../lib/relative-time";
import type { UpdateState } from "../../lib/updates";

/** The Updates row in plain words. */
export function updateStatusText(state: UpdateState, now: number = Date.now()): string {
  switch (state.kind) {
    case "unsupported":
      return "Updates are checked in installed builds.";
    case "idle":
      return state.checkedAt === null
        ? "Not checked yet"
        : `Up to date · checked ${relativeTime(state.checkedAt, now)}`;
    case "checking":
      return "Checking…";
    case "available":
      return `Version ${state.version} is available`;
    case "downloading":
      return `Downloading version ${state.version} · ${state.percent}%`;
    case "ready":
      return `Version ${state.version} is ready`;
    case "error":
      return `Couldn't check for updates: ${state.message}`;
  }
}
