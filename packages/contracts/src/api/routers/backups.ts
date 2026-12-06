import { z } from "zod";
import { base } from "../meta.js";

/** A backup file kept by the engine (ADR-0051). */
export const BackupSchema = z.object({
  /** The file's name, which identifies it. */
  name: z.string(),
  size: z.number().int(),
  createdAt: z.number().int(),
  trigger: z.enum(["manual", "scheduled"]),
  engineVersion: z.string(),
});
export type Backup = z.infer<typeof BackupSchema>;

export const BackupSettingsSchema = z.object({
  /** Back up every day at this time (engine's time zone, "HH:MM"); null = only by hand. */
  dailyAt: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .nullable(),
  /** How many backups to keep; older ones are deleted after each new one. */
  keep: z.number().int().min(1).max(365),
});
export type BackupSettings = z.infer<typeof BackupSettingsSchema>;

export const DEFAULT_BACKUP_SETTINGS: BackupSettings = { dailyAt: null, keep: 7 };

export const BackupsStateSchema = z.object({
  settings: BackupSettingsSchema,
  /** A passphrase is set, so backups can be made (by hand or on schedule). */
  hasPassphrase: z.boolean(),
  /** The engine computer's time zone, which `dailyAt` is in. */
  timeZone: z.string(),
  nextRunAt: z.number().int().nullable(),
  /** Why the last scheduled backup failed; null when it worked. */
  lastError: z.string().nullable(),
  backups: z.array(BackupSchema),
});
export type BackupsState = z.infer<typeof BackupsStateSchema>;

const Name = z.string().regex(/^[\w.-]+\.selfhost-backup$/, "Not a backup's name");
const Passphrase = z.string().min(8, "Use at least 8 characters").max(500);

const access = {
  access: { kind: "permission", permissions: ["BACKUPS_MANAGE"], scope: "workspace" },
} as const;

export const backupsContract = {
  get: base.meta(access).route({ method: "GET", path: "/backups" }).output(BackupsStateSchema),
  setSettings: base
    .meta(access)
    .route({ method: "PUT", path: "/backups/settings" })
    .input(BackupSettingsSchema)
    .output(BackupsStateSchema),
  /**
   * Set the passphrase backups are sealed with. The engine keeps it (sealed with its own key) for
   * scheduled backups; it's never given back. Restoring a backup needs the passphrase it was made
   * with.
   */
  setPassphrase: base
    .meta(access)
    .route({ method: "PUT", path: "/backups/passphrase" })
    .input(z.object({ passphrase: Passphrase }))
    .output(BackupsStateSchema),
  create: base.meta(access).route({ method: "POST", path: "/backups" }).output(BackupSchema),
  /** A backup's file, base64, to save somewhere else. */
  download: base
    .meta(access)
    .route({ method: "GET", path: "/backups/{name}" })
    .input(z.object({ name: Name }))
    .output(z.object({ name: z.string(), content: z.string() })),
  remove: base
    .meta(access)
    .route({ method: "DELETE", path: "/backups/{name}" })
    .input(z.object({ name: Name }))
    .output(z.object({ name: z.string() })),
  /**
   * Replace the whole workspace with a backup (one of the engine's, or a file, base64), opened
   * with its passphrase. Every app stops; then the engine shuts down so its next start runs on
   * the restored data (the desktop app starts it again). Refused, changing nothing, if the
   * passphrase is wrong or the backup comes from a newer engine.
   */
  restore: base
    .meta(access)
    .route({ method: "POST", path: "/backups/restore" })
    .input(
      z.object({
        name: Name.optional(),
        /** base64 of an uploaded backup file (up to ~100 MB). */
        content: z.string().max(140_000_000).optional(),
        passphrase: z.string().min(1).max(500),
      }),
    )
    .output(z.object({ workspace: z.string(), restartsEngine: z.boolean() })),
};
