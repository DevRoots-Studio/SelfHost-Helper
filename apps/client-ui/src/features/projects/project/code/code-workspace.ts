import type { EditorState } from "@codemirror/state";
import { useSyncExternalStore } from "react";

export interface OpenFile {
  path: string;
  /** null until loaded (or when it can't be edited). */
  state: EditorState | null;
  /** Content as last loaded or saved, to know if there are unsaved changes. */
  saved: string;
  modifiedAt: number;
  readOnly: boolean;
  dirty: boolean;
  loading: boolean;
  /** Why it can't be shown, or a save problem. */
  note: string | null;
  conflict: boolean;
}

/**
 * Open files of one app in the code editor. Lives outside React so unsaved edits, undo history
 * and open tabs survive switching to another tab and back. Components subscribe with
 * `useCodeWorkspace`; editor keystrokes update `state` without re-rendering anything.
 */
export class CodeWorkspace {
  files: OpenFile[] = [];
  active: string | null = null;
  expanded = new Set<string>([""]);
  #version = 0;
  readonly #listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  version = () => this.#version;

  #emit() {
    this.#version++;
    for (const l of this.#listeners) l();
  }

  file(path: string) {
    return this.files.find((f) => f.path === path);
  }

  open(path: string): OpenFile {
    let file = this.file(path);
    if (!file) {
      file = {
        path,
        state: null,
        saved: "",
        modifiedAt: 0,
        readOnly: true,
        dirty: false,
        loading: true,
        note: null,
        conflict: false,
      };
      this.files = [...this.files, file];
    }
    this.active = path;
    this.#emit();
    return file;
  }

  update(path: string, patch: Partial<OpenFile>) {
    if (!this.file(path)) return;
    // New objects for what changed, so memoized components see the change.
    this.files = this.files.map((f) => (f.path === path ? { ...f, ...patch } : f));
    this.#emit();
  }

  /** Keeps the latest editor state; re-renders only when the dirty flag flips. */
  edited(path: string, state: EditorState) {
    const file = this.file(path);
    if (!file) return;
    file.state = state;
    const dirty = state.doc.toString() !== file.saved;
    if (dirty !== file.dirty) this.update(path, { dirty });
  }

  close(path: string) {
    const index = this.files.findIndex((f) => f.path === path);
    if (index === -1) return;
    this.files = this.files.filter((f) => f.path !== path);
    if (this.active === path)
      this.active = (this.files[index] ?? this.files[index - 1])?.path ?? null;
    this.#emit();
  }

  select(path: string) {
    this.active = path;
    this.#emit();
  }

  toggle(folder: string) {
    const next = new Set(this.expanded);
    if (next.has(folder)) next.delete(folder);
    else next.add(folder);
    this.expanded = next;
    this.#emit();
  }

  collapseAll() {
    this.expanded = new Set([""]);
    this.#emit();
  }

  /** After a rename or delete: move or close what was open under `from`. */
  moved(from: string, to: string | null) {
    const under = (p: string) => p === from || p.startsWith(`${from}/`);
    this.files = this.files.flatMap((f) => {
      if (!under(f.path)) return [f];
      return to === null ? [] : [{ ...f, path: to + f.path.slice(from.length) }];
    });
    if (this.active && under(this.active)) {
      this.active =
        to === null ? (this.files[0]?.path ?? null) : to + this.active.slice(from.length);
    }
    this.#emit();
  }
}

const workspaces = new Map<string, CodeWorkspace>();

export function codeWorkspace(serviceId: string): CodeWorkspace {
  let ws = workspaces.get(serviceId);
  if (!ws) {
    ws = new CodeWorkspace();
    workspaces.set(serviceId, ws);
  }
  return ws;
}

export interface CodeWorkspaceSnapshot {
  files: readonly OpenFile[];
  active: string | null;
  expanded: ReadonlySet<string>;
}

/**
 * Re-renders when open files, the active file or expanded folders change. Returns immutable
 * snapshots (new references on change) so the React Compiler memoizes correctly.
 */
export function useCodeWorkspace(ws: CodeWorkspace): CodeWorkspaceSnapshot {
  useSyncExternalStore(ws.subscribe, ws.version);
  return { files: ws.files, active: ws.active, expanded: ws.expanded };
}
