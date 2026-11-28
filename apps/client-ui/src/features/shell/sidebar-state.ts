import { Atom } from "effect/reactivity";
import { persisted } from "../../lib/state/persisted";
import { appRegistry } from "../../lib/state/registry";

/** Sidebar shown or hidden (Ctrl/⌘+B). */
export const sidebarOpenAtom = persisted<boolean>("sidebar-open", true, (raw) =>
  typeof raw === "boolean" ? raw : undefined,
);

export function toggleSidebar(): void {
  appRegistry.set(sidebarOpenAtom, !appRegistry.get(sidebarOpenAtom));
}

export interface AppGroup {
  id: string;
  name: string;
  collapsed: boolean;
  projectIds: string[];
  /** Palette key; null/absent = no color. */
  color?: string | null;
}

type GroupsByWorkspace = Record<string, AppGroup[]>;

const isGroup = (g: unknown): g is AppGroup => {
  const x = g as AppGroup;
  return (
    typeof x?.id === "string" &&
    typeof x.name === "string" &&
    typeof x.collapsed === "boolean" &&
    Array.isArray(x.projectIds) &&
    x.projectIds.every((id) => typeof id === "string")
  );
};

/** App groups in the sidebar, per workspace, kept on this device only (ADR-0035). */
const groupsAtom = persisted<GroupsByWorkspace>("sidebar-groups", {}, (raw) => {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const out: GroupsByWorkspace = {};
  for (const [ws, groups] of Object.entries(raw)) {
    if (Array.isArray(groups)) out[ws] = groups.filter(isGroup);
  }
  return out;
});

const NO_GROUPS: AppGroup[] = [];

/** One workspace's groups; unchanged workspaces keep their identity (no re-render). */
export const workspaceGroupsAtom = Atom.family((connectionId: string) =>
  Atom.make((get) => get(groupsAtom)[connectionId] ?? NO_GROUPS),
);

function update(connectionId: string, f: (groups: AppGroup[]) => AppGroup[]): void {
  const all = appRegistry.get(groupsAtom);
  appRegistry.set(groupsAtom, { ...all, [connectionId]: f(all[connectionId] ?? []) });
}

export const groupActions = {
  create(connectionId: string, name: string, color: string | null, projectId?: string): void {
    const id = crypto.randomUUID();
    update(connectionId, (groups) => [
      ...groups.map((g) => ({ ...g, projectIds: g.projectIds.filter((p) => p !== projectId) })),
      { id, name, color, collapsed: false, projectIds: projectId ? [projectId] : [] },
    ]);
  },
  rename(connectionId: string, groupId: string, name: string, color: string | null): void {
    update(connectionId, (groups) =>
      groups.map((g) => (g.id === groupId ? { ...g, name, color } : g)),
    );
  },
  remove(connectionId: string, groupId: string): void {
    update(connectionId, (groups) => groups.filter((g) => g.id !== groupId));
  },
  toggle(connectionId: string, groupId: string): void {
    update(connectionId, (groups) =>
      groups.map((g) => (g.id === groupId ? { ...g, collapsed: !g.collapsed } : g)),
    );
  },
  /** Put an app in a group (or back to ungrouped with `null`). */
  move(connectionId: string, projectId: string, groupId: string | null): void {
    update(connectionId, (groups) =>
      groups.map((g) => {
        const without = g.projectIds.filter((p) => p !== projectId);
        return { ...g, projectIds: g.id === groupId ? [...without, projectId] : without };
      }),
    );
  },
};
