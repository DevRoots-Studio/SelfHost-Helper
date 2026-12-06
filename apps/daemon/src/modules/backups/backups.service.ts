import fs from "node:fs/promises";
import path from "node:path";
import { Logger } from "@nestjs/common";
import { ORPCError } from "@orpc/server";
import {
  BackupSettingsSchema,
  DEFAULT_BACKUP_SETTINGS,
  type Backup,
  type BackupSettings,
  type BackupsState,
} from "@selfhost/contracts";
import {
  backupQueries,
  identityQueries,
  uuidv7,
  projectQueries,
  schemaVersion,
  type Store,
} from "@selfhost/db";
import type { Caller } from "../../gateway/access.js";
import type { SecretBox } from "../../core/secrets/secret-box.js";
import type { DeploymentRunner } from "../projects/runtime/deployment-runner.js";
import { BackupError, pack, readManifest, unpack } from "./archive.js";

const EXT = ".selfhost-backup";
const DAY = 24 * 3600_000;

interface Stored {
  dailyAt?: string | null;
  keep?: number;
  /** The passphrase, sealed with the engine's key. */
  passphrase?: string;
  lastError?: string | null;
}

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The next time it's `hh:mm` on this computer's clock, after `now`. */
export function nextDaily(dailyAt: string, now: number): number {
  const [h, m] = dailyAt.split(":").map(Number) as [number, number];
  const at = new Date(now);
  at.setHours(h, m, 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

const slug = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[^\w-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 40) || "workspace";

const stamp = (t: number) =>
  new Date(t).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-");

/**
 * Workspace backups (ADR-0051): made by hand or daily, kept in `<dataDir>/backups/`, restored
 * from there or from an uploaded file.
 */
export class BackupsService {
  readonly #log = new Logger("Backups");
  readonly #dir: string;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #nextRunAt: number | null = null;
  /** One backup or restore at a time. */
  #chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly o: {
      store: Store;
      secrets: SecretBox;
      runner: DeploymentRunner;
      dataDir: string;
      engineVersion: string;
      /** After a restore: shut the engine down so it starts on the restored data. */
      restart: () => void;
      now?: () => number;
    },
  ) {
    this.#dir = path.join(o.dataDir, "backups");
  }

  #now() {
    return this.o.now?.() ?? Date.now();
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#chain.catch(() => undefined).then(work);
    this.#chain = next.catch(() => undefined);
    return next;
  }

  async #workspace() {
    const ws = await this.o.store.run((db) => identityQueries(this.o.store.t).getWorkspace(db));
    if (!ws)
      throw new ORPCError("PRECONDITION_FAILED", { message: "This engine has no workspace yet." });
    return ws;
  }

  async #stored(): Promise<Stored> {
    const ws = await this.#workspace();
    return ((ws.settings as { backups?: Stored }).backups ?? {}) as Stored;
  }

  async #save(patch: Partial<Stored>): Promise<void> {
    await this.o.store.tx(async (db) => {
      const q = identityQueries(this.o.store.t);
      const ws = await q.getWorkspace(db);
      if (!ws) return;
      const backups = { ...((ws.settings as { backups?: Stored }).backups ?? {}), ...patch };
      await q.setWorkspaceSettings(db, ws.id, { ...ws.settings, backups });
    });
  }

  #settings(stored: Stored): BackupSettings {
    const parsed = BackupSettingsSchema.safeParse({
      dailyAt: stored.dailyAt ?? DEFAULT_BACKUP_SETTINGS.dailyAt,
      keep: stored.keep ?? DEFAULT_BACKUP_SETTINGS.keep,
    });
    return parsed.success ? parsed.data : DEFAULT_BACKUP_SETTINGS;
  }

  async #audit(
    caller: Caller | null,
    action: string,
    target: string,
    metadata: Record<string, unknown> = {},
  ) {
    const ws = await this.#workspace();
    await this.o.store.run((db) =>
      identityQueries(this.o.store.t).appendAudit(db, {
        id: uuidv7(),
        workspaceId: ws.id,
        actorUserId: caller?.userId ?? null,
        actorDeviceId: caller?.deviceId ?? null,
        action,
        target,
        metadata,
        at: this.#now(),
      }),
    );
  }

  async get(): Promise<BackupsState> {
    const stored = await this.#stored();
    return {
      settings: this.#settings(stored),
      hasPassphrase: Boolean(stored.passphrase),
      timeZone: timeZone(),
      nextRunAt: this.#nextRunAt,
      lastError: stored.lastError ?? null,
      backups: await this.#list(),
    };
  }

  async setSettings(caller: Caller, settings: BackupSettings): Promise<BackupsState> {
    await this.#save({ dailyAt: settings.dailyAt, keep: settings.keep, lastError: null });
    await this.#audit(caller, "backups.settings_changed", "backups", { ...settings });
    await this.schedule();
    return this.get();
  }

  async setPassphrase(caller: Caller, passphrase: string): Promise<BackupsState> {
    await this.#save({ passphrase: this.o.secrets.encrypt(passphrase) });
    await this.#audit(caller, "backups.passphrase_changed", "backups");
    return this.get();
  }

  async create(caller: Caller | null, trigger: "manual" | "scheduled" = "manual"): Promise<Backup> {
    return this.#serial(async () => {
      const stored = await this.#stored();
      if (!stored.passphrase) {
        throw new ORPCError("PRECONDITION_FAILED", {
          message: "Set a backup passphrase first: backups are sealed with it.",
        });
      }
      const ws = await this.#workspace();
      const createdAt = this.#now();
      const rows = await this.o.store.run((db) => backupQueries(this.o.store.t).read(db));
      const bytes = await pack({
        rows,
        engine: this.o.secrets,
        passphrase: this.o.secrets.decrypt(stored.passphrase),
        manifest: {
          engineVersion: this.o.engineVersion,
          schemaVersion: schemaVersion(),
          createdAt,
          workspace: { id: ws.id, name: ws.name },
          trigger,
        },
      });
      await fs.mkdir(this.#dir, { recursive: true, mode: 0o700 });
      const name = `${slug(ws.name)}-${stamp(createdAt)}${EXT}`;
      const file = path.join(this.#dir, name);
      const tmp = `${file}.tmp`;
      await fs.writeFile(tmp, bytes, { mode: 0o600 });
      await fs.rename(tmp, file);
      await this.#audit(caller, "backups.created", name, { trigger, size: bytes.length });
      await this.#prune(this.#settings(stored).keep);
      return { name, size: bytes.length, createdAt, trigger, engineVersion: this.o.engineVersion };
    });
  }

  async download(name: string): Promise<{ name: string; content: string }> {
    return { name, content: (await this.#read(name)).toString("base64") };
  }

  async remove(caller: Caller, name: string): Promise<{ name: string }> {
    await fs.rm(this.#path(name), { force: true });
    await this.#audit(caller, "backups.deleted", name);
    return { name };
  }

  async restore(
    caller: Caller,
    input: { name?: string | undefined; content?: string | undefined; passphrase: string },
  ): Promise<{ workspace: string; restartsEngine: boolean }> {
    return this.#serial(async () => {
      const bytes = input.name
        ? await this.#read(input.name)
        : input.content
          ? Buffer.from(input.content, "base64")
          : undefined;
      if (!bytes) throw new ORPCError("BAD_REQUEST", { message: "Choose a backup to restore." });
      let opened;
      try {
        // Everything is checked before anything changes.
        opened = await unpack({
          bytes,
          passphrase: input.passphrase,
          engine: this.o.secrets,
          schemaVersion: schemaVersion(),
        });
      } catch (error) {
        if (error instanceof BackupError) {
          throw new ORPCError(error.reason === "format" ? "BAD_REQUEST" : "PRECONDITION_FAILED", {
            message: error.message,
          });
        }
        throw error;
      }
      // Every app stops first: their processes belong to the workspace being replaced.
      const ws = await this.#workspace();
      const services = await this.o.store.run((db) =>
        projectQueries(this.o.store.t).listServices(db, ws.id),
      );
      for (const service of services) {
        await this.o.runner
          .stop(service)
          .catch((e: unknown) => this.#log.warn(`Couldn't stop ${service.id}: ${String(e)}`));
      }
      await this.o.store.tx((db) => backupQueries(this.o.store.t).replace(db, opened.rows));
      await this.#audit(caller, "backups.restored", opened.manifest.workspace.name, {
        createdAt: opened.manifest.createdAt,
        engineVersion: opened.manifest.engineVersion,
      }).catch(() => undefined);
      this.#log.log(`Restored the backup of ${opened.manifest.workspace.name}; restarting.`);
      // Answer first, then shut down; the next start reconciles apps with the restored data.
      setTimeout(() => this.o.restart(), 300).unref();
      return { workspace: opened.manifest.workspace.name, restartsEngine: true };
    });
  }

  /** (Re)plan the daily backup. */
  async schedule(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#nextRunAt = null;
    let stored: Stored;
    try {
      stored = await this.#stored();
    } catch {
      return; // no workspace yet
    }
    const { dailyAt } = this.#settings(stored);
    if (!dailyAt) return;
    const at = nextDaily(dailyAt, this.#now());
    this.#nextRunAt = at;
    // Timers can't wait more than ~24.8 days; a day is fine.
    this.#timer = setTimeout(
      () => {
        void this.create(null, "scheduled")
          .then(() => this.#save({ lastError: null }))
          .catch(async (error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            this.#log.warn(`Scheduled backup failed: ${message}`);
            await this.#save({ lastError: message }).catch(() => undefined);
          })
          .finally(() => void this.schedule());
      },
      Math.min(at - this.#now(), DAY + 60_000),
    );
    this.#timer.unref();
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #path(name: string): string {
    if (!/^[\w.-]+\.selfhost-backup$/.test(name))
      throw new ORPCError("BAD_REQUEST", { message: "Not a backup's name" });
    return path.join(this.#dir, name);
  }

  async #read(name: string): Promise<Buffer> {
    try {
      return await fs.readFile(this.#path(name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new ORPCError("NOT_FOUND", { message: "That backup isn't there anymore." });
      }
      throw error;
    }
  }

  async #list(): Promise<Backup[]> {
    let names: string[];
    try {
      names = (await fs.readdir(this.#dir)).filter((n) => n.endsWith(EXT));
    } catch {
      return [];
    }
    const out: Backup[] = [];
    for (const name of names) {
      try {
        const file = path.join(this.#dir, name);
        const bytes = await fs.readFile(file);
        const m = await readManifest(bytes);
        out.push({
          name,
          size: bytes.length,
          createdAt: m.createdAt,
          trigger: m.trigger,
          engineVersion: m.engineVersion,
        });
      } catch {
        // not a readable backup: not listed
      }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  async #prune(keep: number): Promise<void> {
    const all = await this.#list();
    for (const old of all.slice(keep)) await fs.rm(path.join(this.#dir, old.name), { force: true });
  }
}
