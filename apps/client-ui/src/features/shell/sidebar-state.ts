import type { Category, Project } from "@selfhost/contracts";
import { Atom } from "effect/reactivity";
import { daemon } from "../../lib/broker/atoms";
import { idlePoll } from "../../lib/state/live";
import { persisted } from "../../lib/state/persisted";
import { appRegistry, refresh } from "../../lib/state/registry";
import { remote } from "../../lib/state/remote";
import { projectsAtom } from "../projects/atoms";

/** Sidebar shown or hidden (Ctrl/⌘+B). */
export const sidebarOpenAtom = persisted<boolean>("sidebar-open", true, (raw) =>
  typeof raw === "boolean" ? raw : undefined,
);

export function toggleSidebar(): void {
  appRegistry.set(sidebarOpenAtom, !appRegistry.get(sidebarOpenAtom));
}

/** A sidebar group as the sidebar shows it: the workspace's group, its apps, and if it's folded. */
export interface AppGroup {
  id: string;
  name: string;
  /** Palette key; null = no color. */
  color: string | null;
  /** Folded on this device. */
  collapsed: boolean;
  projectIds: string[];
}

/**
 * The workspace's sidebar groups. They live on the engine, so every member and device sees the
 * same ones; changes come as `category.changed` events.
 */
export const categoriesAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).categories.list(), {
    label: `categories:${connectionId}`,
    refreshMs: () => idlePoll(connectionId, 15_000),
  }),
);

type IdsByWorkspace = Record<string, string[]>;

const parseIds = (raw: unknown): IdsByWorkspace | undefined => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const out: IdsByWorkspace = {};
  for (const [ws, ids] of Object.entries(raw)) {
    if (Array.isArray(ids)) out[ws] = ids.filter((id): id is string => typeof id === "string");
  }
  return out;
};

/** Which groups are folded, per workspace: a view preference of this device only. */
const collapsedAtom = persisted<IdsByWorkspace>("sidebar-collapsed", {}, parseIds);

const NONE: string[] = [];

export const collapsedGroupsAtom = Atom.family((connectionId: string) =>
  Atom.make((get) => get(collapsedAtom)[connectionId] ?? NONE),
);

/** Groups in their order, each with its apps (in the app list's order). */
export function buildGroups(
  categories: readonly Category[],
  projects: readonly Project[],
  collapsed: readonly string[],
): AppGroup[] {
  return categories.map((c) => ({
    id: c.id,
    name: c.name,
    color: c.color,
    collapsed: collapsed.includes(c.id),
    projectIds: projects.filter((p) => p.categoryId === c.id).map((p) => p.id),
  }));
}

function reload(connectionId: string): void {
  refresh(categoriesAtom(connectionId), projectsAtom(connectionId));
}

export const groupActions = {
  async create(
    connectionId: string,
    name: string,
    color: string | null,
    projectId?: string,
  ): Promise<void> {
    const client = await daemon(connectionId);
    const created = await client.categories.create({ name, color });
    if (projectId) await client.projects.update({ id: projectId, categoryId: created.id });
    reload(connectionId);
  },
  async rename(
    connectionId: string,
    groupId: string,
    name: string,
    color: string | null,
  ): Promise<void> {
    await (await daemon(connectionId)).categories.update({ id: groupId, name, color });
    reload(connectionId);
  },
  async remove(connectionId: string, groupId: string): Promise<void> {
    await (await daemon(connectionId)).categories.delete({ id: groupId });
    reload(connectionId);
  },
  /** Put an app in a group (or back to ungrouped with `null`). */
  async move(connectionId: string, projectId: string, groupId: string | null): Promise<void> {
    await (await daemon(connectionId)).projects.update({ id: projectId, categoryId: groupId });
    reload(connectionId);
  },
  /** Fold or unfold, on this device only. */
  toggle(connectionId: string, groupId: string): void {
    const all = appRegistry.get(collapsedAtom);
    const mine = all[connectionId] ?? [];
    appRegistry.set(collapsedAtom, {
      ...all,
      [connectionId]: mine.includes(groupId)
        ? mine.filter((id) => id !== groupId)
        : [...mine, groupId],
    });
  },
};

// ---- groups kept on this device before they moved to the engine -------------------------------

interface LocalGroup {
  name: string;
  color?: string | null;
  collapsed?: boolean;
  projectIds: string[];
}

const LEGACY_KEY = "selfhost:sidebar-groups";

function readLegacy(): Record<string, LocalGroup[]> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "null");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
    const out: Record<string, LocalGroup[]> = {};
    for (const [ws, groups] of Object.entries(raw)) {
      if (!Array.isArray(groups)) continue;
      out[ws] = groups.filter(
        (g): g is LocalGroup =>
          typeof g?.name === "string" &&
          Array.isArray(g.projectIds) &&
          g.projectIds.every((id: unknown) => typeof id === "string"),
      );
    }
    return out;
  } catch {
    return {};
  }
}

function writeLegacy(all: Record<string, LocalGroup[]>): void {
  try {
    if (Object.keys(all).length === 0) localStorage.removeItem(LEGACY_KEY);
    else localStorage.setItem(LEGACY_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable: nothing was there to import either.
  }
}

export interface ImportStep {
  name: string;
  color: string | null;
  /** An engine group with the same name (another device imported it already), or null. */
  existingId: string | null;
  /** Apps to put in it: ones that still exist and aren't in a group yet. */
  projectIds: string[];
}

/** What importing this device's old groups would do; never moves an app that's already grouped. */
export function planImport(
  local: readonly LocalGroup[],
  categories: readonly Category[],
  projects: readonly Project[],
): ImportStep[] {
  const ungrouped = new Set(projects.filter((p) => p.categoryId === null).map((p) => p.id));
  return local.map((g) => {
    const name = g.name.trim().slice(0, 40) || "Group";
    const existing = categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    const projectIds = g.projectIds.filter((id) => ungrouped.has(id));
    for (const id of projectIds) ungrouped.delete(id);
    return { name, color: g.color ?? null, existingId: existing?.id ?? null, projectIds };
  });
}

/**
 * Groups made on this device before they were shared: create them on the engine (or reuse one
 * with the same name), move their apps, and forget the local copy. Runs once per workspace, for
 * someone who may change groups.
 */
export async function importLocalGroups(
  connectionId: string,
  categories: readonly Category[],
  projects: readonly Project[],
): Promise<boolean> {
  const all = readLegacy();
  const local = all[connectionId];
  if (!local) return false;
  const client = await daemon(connectionId);
  const collapsed: string[] = [];
  for (const [i, step] of planImport(local, categories, projects).entries()) {
    const id =
      step.existingId ??
      (await client.categories.create({ name: step.name, color: step.color })).id;
    for (const projectId of step.projectIds) {
      await client.projects.update({ id: projectId, categoryId: id });
    }
    if (local[i]?.collapsed) collapsed.push(id);
  }
  delete all[connectionId];
  writeLegacy(all);
  if (collapsed.length > 0) {
    const folded = appRegistry.get(collapsedAtom);
    appRegistry.set(collapsedAtom, { ...folded, [connectionId]: collapsed });
  }
  reload(connectionId);
  return true;
}
