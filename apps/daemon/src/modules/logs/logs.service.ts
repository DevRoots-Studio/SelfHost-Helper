import fs from "node:fs";
import path from "node:path";
import { Logger } from "@nestjs/common";
import { ORPCError } from "@orpc/server";
import { DEFAULT_LOG_RETENTION, LogRetentionSchema, type LogRetention } from "@selfhost/contracts";
import { identityQueries, type Store } from "@selfhost/db";
import { pruneLogs } from "@selfhost/supervisor-protocol";
import type { DaemonConfig } from "../../core/config.js";

const DAY = 24 * 3600_000;

/** The workspace's log retention (ADR-0028), and the background sweep that applies it. */
export class LogsService {
  readonly #log = new Logger("Logs");
  readonly #dir: string;

  constructor(
    private readonly store: Store,
    config: Pick<DaemonConfig, "dataDir">,
  ) {
    this.#dir = path.join(config.dataDir, "logs");
  }

  async retention(): Promise<LogRetention> {
    const ws = await this.store.run((db) => identityQueries(this.store.t).getWorkspace(db));
    const saved = LogRetentionSchema.safeParse(
      (ws?.settings as { logRetention?: unknown } | undefined)?.logRetention,
    );
    return saved.success ? saved.data : DEFAULT_LOG_RETENTION;
  }

  async setRetention(next: LogRetention): Promise<LogRetention> {
    await this.store.tx(async (db) => {
      const q = identityQueries(this.store.t);
      const ws = await q.getWorkspace(db);
      if (!ws) throw new ORPCError("NOT_FOUND", { message: "Workspace not set up" });
      await q.setWorkspaceSettings(db, ws.id, { ...ws.settings, logRetention: next });
    });
    return next;
  }

  /** Apply the retention to every app's logs. Returns how many segments were deleted. */
  async sweep(now = Date.now()): Promise<number> {
    const policy = await this.retention();
    let removed = 0;
    let services: string[];
    try {
      services = fs.readdirSync(this.#dir);
    } catch {
      return 0;
    }
    for (const id of services) {
      try {
        removed += pruneLogs(
          path.join(this.#dir, id),
          { maxAgeMs: policy.maxAgeDays * DAY, maxBytes: policy.maxSizeMb * 1024 * 1024 },
          now,
        );
      } catch (error) {
        this.#log.warn(`Couldn't prune logs of ${id}: ${String(error)}`);
      }
    }
    if (removed > 0) this.#log.log(`Removed ${removed} old log segment(s)`);
    return removed;
  }
}
