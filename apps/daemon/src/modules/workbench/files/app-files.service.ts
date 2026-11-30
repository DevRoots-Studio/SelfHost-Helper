import fs from "node:fs/promises";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { FileContent, FileEntry } from "@selfhost/contracts";
import type { Caller } from "../../../gateway/access.js";
import type { AppContext } from "../app-context.js";
import { PathError, resolveInside, toRelative } from "./safe-path.js";

/** Files above this size open read-only ("too large to edit here"). */
export const MAX_EDITABLE_BYTES = 2 * 1024 * 1024;
const SNIFF_BYTES = 8000;
const MAX_ENTRIES = 5000;

const stat = (root: string, absolute: string, s: { size: number; mtimeMs: number }) => ({
  path: toRelative(root, absolute),
  size: s.size,
  modifiedAt: Math.floor(s.mtimeMs),
});

const fsError = (error: unknown): never => {
  if (error instanceof PathError) throw new ORPCError("BAD_REQUEST", { message: error.message });
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT")
    throw new ORPCError("NOT_FOUND", { message: "That file or folder doesn't exist" });
  if (code === "EEXIST")
    throw new ORPCError("CONFLICT", { message: "Something with that name already exists" });
  if (code === "EACCES" || code === "EPERM")
    throw new ORPCError("FORBIDDEN", { message: "The engine isn't allowed to change that file" });
  if (code === "ENOTEMPTY" || code === "EBUSY")
    throw new ORPCError("CONFLICT", {
      message: "That file is in use. Stop the app and try again.",
    });
  throw error;
};

/**
 * Browse and edit an app's folder (16-v0-feature-parity "File tree"). Every path goes through
 * `resolveInside`, so nothing outside the folder can be read or changed.
 */
export class AppFilesService {
  constructor(private readonly ctx: AppContext) {}

  async list(
    caller: Caller,
    serviceId: string,
    relative: string,
  ): Promise<{ path: string; entries: FileEntry[] }> {
    const root = this.ctx.root(await this.ctx.service(caller, serviceId));
    try {
      const dir = resolveInside(root, relative);
      const dirents = (await fs.readdir(dir, { withFileTypes: true })).slice(0, MAX_ENTRIES);
      const entries = await Promise.all(
        dirents.map(async (d): Promise<FileEntry | null> => {
          const absolute = path.join(dir, d.name);
          try {
            const s = await fs.stat(absolute);
            return {
              name: d.name,
              path: toRelative(root, absolute),
              kind: s.isDirectory() ? "directory" : "file",
              size: s.isDirectory() ? 0 : s.size,
              modifiedAt: Math.floor(s.mtimeMs),
            };
          } catch {
            return null; // broken link or vanished meanwhile
          }
        }),
      );
      return {
        path: toRelative(root, dir),
        entries: entries
          .filter((e): e is FileEntry => e !== null)
          .sort((a, b) =>
            a.kind === b.kind
              ? a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true })
              : a.kind === "directory"
                ? -1
                : 1,
          ),
      };
    } catch (error) {
      return fsError(error);
    }
  }

  async read(caller: Caller, serviceId: string, relative: string): Promise<FileContent> {
    const root = this.ctx.root(await this.ctx.service(caller, serviceId));
    try {
      const file = resolveInside(root, relative);
      const s = await fs.stat(file);
      if (s.isDirectory()) throw new ORPCError("BAD_REQUEST", { message: "That's a folder" });
      const base = { ...stat(root, file, s), content: null, binary: false, tooLarge: false };
      if (s.size > MAX_EDITABLE_BYTES) return { ...base, tooLarge: true };
      const bytes = await fs.readFile(file);
      if (bytes.subarray(0, SNIFF_BYTES).includes(0)) return { ...base, binary: true };
      return { ...base, content: bytes.toString("utf8") };
    } catch (error) {
      if (error instanceof ORPCError) throw error;
      return fsError(error);
    }
  }

  async write(
    caller: Caller,
    serviceId: string,
    relative: string,
    content: string,
    expectedModifiedAt?: number,
  ) {
    const service = await this.ctx.service(caller, serviceId);
    const root = this.ctx.root(service);
    try {
      const file = writable(root, resolveInside(root, relative));
      if (expectedModifiedAt !== undefined) {
        const current = await fs.stat(file).catch(() => undefined);
        if (current && Math.floor(current.mtimeMs) !== expectedModifiedAt) {
          throw new ORPCError("CONFLICT", {
            message: "This file changed on disk since you opened it",
            data: { reason: "CHANGED_ON_DISK" },
          });
        }
      }
      await fs.writeFile(file, content, "utf8");
      const result = stat(root, file, await fs.stat(file));
      await this.ctx.audit(caller, "files.saved", service.id, { path: result.path });
      return result;
    } catch (error) {
      if (error instanceof ORPCError) throw error;
      return fsError(error);
    }
  }

  async create(caller: Caller, serviceId: string, relative: string, kind: "file" | "directory") {
    const service = await this.ctx.service(caller, serviceId);
    const root = this.ctx.root(service);
    try {
      const target = writable(root, resolveInside(root, relative));
      if (target === root) throw new PathError("Enter a name");
      await fs.mkdir(path.dirname(target), { recursive: true });
      if (kind === "directory") await fs.mkdir(target);
      else await fs.writeFile(target, "", { flag: "wx" });
      const result = stat(root, target, await fs.stat(target));
      await this.ctx.audit(caller, "files.created", service.id, { path: result.path, kind });
      return result;
    } catch (error) {
      return fsError(error);
    }
  }

  async rename(caller: Caller, serviceId: string, from: string, to: string) {
    const service = await this.ctx.service(caller, serviceId);
    const root = this.ctx.root(service);
    try {
      const source = writable(root, resolveInside(root, from));
      const target = writable(root, resolveInside(root, to));
      if (source === root || target === root)
        throw new PathError("The app folder itself can't be renamed");
      const exists = await fs.stat(target).then(
        () => true,
        () => false,
      );
      // Allow changing only the letter case of a name on case-insensitive disks.
      if (exists && source.toLowerCase() !== target.toLowerCase()) {
        throw Object.assign(new Error("exists"), { code: "EEXIST" });
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(source, target);
      const result = stat(root, target, await fs.stat(target));
      await this.ctx.audit(caller, "files.renamed", service.id, {
        from: toRelative(root, source),
        to: result.path,
      });
      return result;
    } catch (error) {
      return fsError(error);
    }
  }

  async remove(caller: Caller, serviceId: string, relative: string) {
    const service = await this.ctx.service(caller, serviceId);
    const root = this.ctx.root(service);
    try {
      const target = writable(root, resolveInside(root, relative));
      if (target === root) throw new PathError("The app folder itself can't be deleted here");
      await fs.lstat(target);
      await fs.rm(target, { recursive: true, force: false });
      const result = toRelative(root, target);
      await this.ctx.audit(caller, "files.deleted", service.id, { path: result });
      return { path: result };
    } catch (error) {
      return fsError(error);
    }
  }
}

/**
 * Git's own folder can be read but not changed here: its config and hooks run commands, and
 * the Git tab is the way to change a repository (ADR-0042).
 */
function writable(root: string, target: string): string {
  if (
    toRelative(root, target)
      .split("/")
      .some((part) => part.toLowerCase() === ".git")
  ) {
    throw new PathError("Git's own files can't be changed here");
  }
  return target;
}
