import { and, asc, eq } from "drizzle-orm";
import type { Db, Tables } from "../core/store.js";

export interface DomainRow {
  id: string;
  workspaceId: string;
  serviceId: string;
  hostname: string;
  createdAt: number;
}

/** Domains of apps (ADR-0025). */
export function domainQueries(t: Tables) {
  const d = t.domains;
  return {
    async list(db: Db, workspaceId: string): Promise<DomainRow[]> {
      return db.select().from(d).where(eq(d.workspaceId, workspaceId)).orderBy(asc(d.hostname));
    },
    async byHostname(db: Db, hostname: string): Promise<DomainRow | undefined> {
      const [row] = await db.select().from(d).where(eq(d.hostname, hostname));
      return row;
    },
    async get(db: Db, workspaceId: string, id: string): Promise<DomainRow | undefined> {
      const [row] = await db
        .select()
        .from(d)
        .where(and(eq(d.workspaceId, workspaceId), eq(d.id, id)));
      return row;
    },
    async insert(db: Db, row: DomainRow): Promise<void> {
      await db.insert(d).values(row);
    },
    async remove(db: Db, workspaceId: string, id: string): Promise<void> {
      await db.delete(d).where(and(eq(d.workspaceId, workspaceId), eq(d.id, id)));
    },
    /** A removed app's domains. */
    async forgetService(db: Db, serviceId: string): Promise<void> {
      await db.delete(d).where(eq(d.serviceId, serviceId));
    },
  };
}

export type DomainQueries = ReturnType<typeof domainQueries>;
