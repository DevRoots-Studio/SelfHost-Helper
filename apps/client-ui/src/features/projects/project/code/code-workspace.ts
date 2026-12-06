import type { EditorState } from "@codemirror/state";
import { useSyncExternalStore } from "react";

export type LineBreak = "\n" | "\r\n";

export interface OpenFile {
  path: string;
  /** null until loaded (or when it can't be edited). */
  state: EditorState | null;
  /** Content as last loaded or saved (with \n line breaks), to know if there are unsaved changes. */
  saved: string;
  /** The file's line break on disk; restored when saving. */
  eol: LineBreak;
  modifiedAt: number;
  readOnly: boolean;
  dirty: boolean;
  loading: boolean;
  /** Why it can't be shown, or a save problem. */
  note: string | null;
  conflict: boolean;
  /** Loading it failed: the note is the error, and nothing is shown as its content (E2). */
  failed?: boolean;
}

/**
 * File text as the editor holds it. CodeMirror always uses \n internally, so a file with \r\n
 * line breaks would otherwise look changed the moment it opens.
 */
export function fromDisk(content: string): { text: string; eol: LineBreak } {
  const eol: LineBreak = content.includes("\r\n") ? "\r\n" : "\n";
  return { text: content.replace(/\r\n?/g, "\n"), eol };
}

/** Editor text back to what goes on disk, with the file's own line breaks. */
export function toDisk(text: string, eol: LineBreak): string {
  return eol === "\n" ? text : text.replace(/\n/g, eol);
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
  treeVisible = true;
  /** What the sidebar shows: the file tree, or search in files. */
  sidebar: "files" | "search" = "files";
  /** Where the cursor goes once that file shows (a search result), then cleared. */
  jump: Jump | null = null;
  /** Recently closed files, newest last, for reopening (Ctrl/⌘+Shift+T). */
  #closed: string[] = [];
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
        eol: "\n",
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
    this.#closed = [...this.#closed.filter((p) => p !== path), path].slice(-20);
    if (this.active === path)
      this.active = (this.files[index] ?? this.files[index - 1])?.path ?? null;
    this.#emit();
  }

  /** The most recently closed file that isn't open again, taken off the list. */
  takeClosed(): string | null {
    while (this.#closed.length) {
      const path = this.#closed.pop()!;
      if (!this.file(path)) return path;
    }
    return null;
  }

  /** Select the next (1) or previous (-1) tab, wrapping around. */
  cycle(delta: number) {
    if (this.files.length < 2) return;
    const index = this.files.findIndex((f) => f.path === this.active);
    const next = (index + delta + this.files.length) % this.files.length;
    this.select(this.files[next]!.path);
  }

  select(path: string) {
    this.active = path;
    this.#emit();
  }

  /** Show the sidebar with this view (Ctrl/⌘+Shift+F opens search). */
  showSidebar(view: "files" | "search") {
    this.sidebar = view;
    this.treeVisible = true;
    this.#emit();
  }

  /** Put the cursor on a match once its file shows. */
  goTo(jump: Jump) {
    this.jump = jump;
    this.#emit();
  }

  /** The editor took the jump. */
  jumped() {
    this.jump = null;
  }

  toggleTree() {
    this.treeVisible = !this.treeVisible;
    this.#emit();
  }

  toggle(folder: string) {
    const next = new Set(this.expanded);
    if (next.has(folder)) next.delete(folder);
    else next.add(folder);
    this.expanded = next;
    this.#emit();
  }

  /** Expand every folder on the way to a file (e.g. after quick open). */
  reveal(path: string) {
    const next = new Set(this.expanded);
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join("/"));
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
  treeVisible: boolean;
  sidebar: "files" | "search";
  jump: Jump | null;
}

/** A place in a file: 1-based line, 0-based column, and how many characters to select. */
export interface Jump {
  path: string;
  line: number;
  column: number;
  length: number;
}

/**
 * Re-renders when open files, the active file or expanded folders change. Returns immutable
 * snapshots (new references on change) so the React Compiler memoizes correctly.
 */
export function useCodeWorkspace(ws: CodeWorkspace): CodeWorkspaceSnapshot {
  useSyncExternalStore(ws.subscribe, ws.version);
  return {
    files: ws.files,
    active: ws.active,
    expanded: ws.expanded,
    treeVisible: ws.treeVisible,
    sidebar: ws.sidebar,
    jump: ws.jump,
  };
}
