import { Atom } from "effect/reactivity";
import { appRegistry } from "../../../lib/state/registry";

export type AppSettingsSection =
  "general" | "running" | "commands" | "automation" | "environment" | "danger";

interface AppSettingsState {
  projectId: string | null;
  section: AppSettingsSection;
  /** A setting to scroll to and highlight once the section shows. */
  target: string | null;
}

/** The app settings pop-up: which app, and which section (null project = closed). */
export const appSettingsAtom = Atom.make<AppSettingsState>({
  projectId: null,
  section: "general",
  target: null,
}).pipe(Atom.keepAlive, Atom.withLabel("appSettings"));

/**
 * W1: a section with edits that only save together (environment variables) holds them here
 * while they're unsaved, so leaving the section or closing the window asks first.
 */
export interface UnsavedWork {
  name: string;
  /** True when it saved. */
  save(): Promise<boolean>;
}
let unsaved: UnsavedWork | null = null;
export function holdUnsaved(work: UnsavedWork | null) {
  unsaved = work;
}
export function unsavedWork(): UnsavedWork | null {
  return unsaved;
}

export function openAppSettings(
  projectId: string,
  section: AppSettingsSection = "general",
  target: string | null = null,
) {
  appRegistry.set(appSettingsAtom, { projectId, section, target });
}

export function closeAppSettings() {
  appRegistry.set(appSettingsAtom, {
    ...appRegistry.get(appSettingsAtom),
    projectId: null,
    target: null,
  });
}
