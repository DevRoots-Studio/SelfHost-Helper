import { Atom } from "effect/reactivity";
import { appRegistry } from "../../../lib/state/registry";

export type AppSettingsSection = "general" | "running" | "environment" | "danger";

interface AppSettingsState {
  projectId: string | null;
  section: AppSettingsSection;
}

/** The app settings pop-up: which app, and which section (null project = closed). */
export const appSettingsAtom = Atom.make<AppSettingsState>({
  projectId: null,
  section: "general",
}).pipe(Atom.keepAlive, Atom.withLabel("appSettings"));

export function openAppSettings(projectId: string, section: AppSettingsSection = "general") {
  appRegistry.set(appSettingsAtom, { projectId, section });
}

export function closeAppSettings() {
  appRegistry.set(appSettingsAtom, { ...appRegistry.get(appSettingsAtom), projectId: null });
}
