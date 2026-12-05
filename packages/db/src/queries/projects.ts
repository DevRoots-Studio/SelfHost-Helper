import type { CommitRef, Plan, ServiceLimits, ServiceSource } from "@selfhost/contracts";
import { and, asc, desc, eq, inArray, isNotNull, max } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db, Tables } from "../core/store.js";

export interface ProjectRow {
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  sortOrder: number;
  /** Sidebar group; null = ungrouped. */
  categoryId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CategoryRow {
  id: string;
  workspaceId: string;
  name: string;
  color: string | null;
  sortOrder: number;
  createdAt: number;
}

export interface ServiceRow {
  id: string;
  workspaceId: string;
  projectId: string;
  name: string;
  kind: string;
  driver: string;
  source: ServiceSource;
  plan: Plan | null;
  restartPolicy: string;
  autoStart: boolean;
  /** CPU and memory caps for container drivers; null = none. */
  limits: ServiceLimits | null;
  port: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface DeploymentRow {
  id: string;
  workspaceId: string;
  serviceId: string;
  number: number;
  trigger: string;
  /** The commit it deployed, when a new commit started it. */
  sourceRevision: CommitRef | null;
  plan: Plan;
  state: string;
  error: string | null;
  createdByUserId: string | null;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
}

export interface TunnelRow {
  id: string;
  workspaceId: string;
  serviceId: string;
  kind: string;
  /** Ciphertext (the daemon encrypts/decrypts). */
  token: string | null;
  hostname: string | null;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface EnvVarRow {
  id: string;
  workspaceId: string;
  serviceId: string;
  key: string;
  /** Ciphertext when `secret` (the daemon encrypts/decrypts). */
  value: string;
  secret: boolean;
  updatedAt: number;
}

/**
 * Projects, services, deployments and service settings. Scoped by workspace id
 * (11-data-and-persistence); callers choose `store.run` or `store.tx`.
 */
export function projectQueries(t: Tables) {
  const inWs = (table: { workspaceId: AnyPgColumn }, ws: string) => eq(table.workspaceId, ws);

  return {
    // ---- projects ----------------------------------------------------------------------------
    async listProjects(db: Db, workspaceId: string): Promise<ProjectRow[]> {
      return db
        .select()
        .from(t.projects)
        .where(inWs(t.projects, workspaceId))
        .orderBy(asc(t.projects.sortOrder), asc(t.projects.createdAt));
    },

    async getProject(db: Db, workspaceId: string, id: string): Promise<ProjectRow | undefined> {
      const [row] = await db
        .select()
        .from(t.projects)
        .where(and(inWs(t.projects, workspaceId), eq(t.projects.id, id)));
      return row;
    },

    async slugExists(db: Db, workspaceId: string, slug: string): Promise<boolean> {
      const [row] = await db
        .select({ id: t.projects.id })
        .from(t.projects)
        .where(and(inWs(t.projects, workspaceId), eq(t.projects.slug, slug)));
      return row !== undefined;
    },

    async insertProject(db: Db, row: ProjectRow) {
      await db.insert(t.projects).values(row);
    },

    async updateProject(
      db: Db,
      workspaceId: string,
      id: string,
      patch: Partial<
        Pick<
          ProjectRow,
          "name" | "description" | "color" | "icon" | "sortOrder" | "categoryId" | "updatedAt"
        >
      >,
    ) {
      await db
        .update(t.projects)
        .set(patch)
        .where(and(inWs(t.projects, workspaceId), eq(t.projects.id, id)));
    },

    // ---- categories (sidebar groups) ----------------------------------------------------------

    async listCategories(db: Db, workspaceId: string): Promise<CategoryRow[]> {
      return db
        .select()
        .from(t.categories)
        .where(inWs(t.categories, workspaceId))
        .orderBy(asc(t.categories.sortOrder), asc(t.categories.createdAt));
    },

    async getCategory(db: Db, workspaceId: string, id: string): Promise<CategoryRow | undefined> {
      const [row] = await db
        .select()
        .from(t.categories)
        .where(and(inWs(t.categories, workspaceId), eq(t.categories.id, id)));
      return row;
    },

    /** The sort order for a group added at the end. */
    async nextCategoryOrder(db: Db, workspaceId: string): Promise<number> {
      const [row] = await db
        .select({ last: max(t.categories.sortOrder) })
        .from(t.categories)
        .where(inWs(t.categories, workspaceId));
      return (row?.last ?? -1) + 1;
    },

    async insertCategory(db: Db, row: CategoryRow) {
      await db.insert(t.categories).values(row);
    },

    async updateCategory(
      db: Db,
      workspaceId: string,
      id: string,
      patch: Partial<Pick<CategoryRow, "name" | "color" | "sortOrder">>,
    ) {
      await db
        .update(t.categories)
        .set(patch)
        .where(and(inWs(t.categories, workspaceId), eq(t.categories.id, id)));
    },

    /** Deletes a group; its apps become ungrouped. */
    async deleteCategory(db: Db, workspaceId: string, id: string) {
      await db
        .update(t.projects)
        .set({ categoryId: null })
        .where(and(inWs(t.projects, workspaceId), eq(t.projects.categoryId, id)));
      await db
        .delete(t.categories)
        .where(and(inWs(t.categories, workspaceId), eq(t.categories.id, id)));
    },

    /** Deletes the project with its services, their deployments and settings. */
    async deleteProject(db: Db, workspaceId: string, id: string) {
      const serviceIds = (
        await db
          .select({ id: t.services.id })
          .from(t.services)
          .where(and(inWs(t.services, workspaceId), eq(t.services.projectId, id)))
      ).map((s) => s.id);
      if (serviceIds.length > 0) {
        await db
          .delete(t.deployments)
          .where(
            and(inWs(t.deployments, workspaceId), inArray(t.deployments.serviceId, serviceIds)),
          );
        await db
          .delete(t.envVars)
          .where(and(inWs(t.envVars, workspaceId), inArray(t.envVars.serviceId, serviceIds)));
        await db
          .delete(t.tunnels)
          .where(and(inWs(t.tunnels, workspaceId), inArray(t.tunnels.serviceId, serviceIds)));
        await db
          .delete(t.serviceAutomation)
          .where(
            and(
              inWs(t.serviceAutomation, workspaceId),
              inArray(t.serviceAutomation.serviceId, serviceIds),
            ),
          );
        await db
          .delete(t.services)
          .where(and(inWs(t.services, workspaceId), inArray(t.services.id, serviceIds)));
      }
      await db.delete(t.projects).where(and(inWs(t.projects, workspaceId), eq(t.projects.id, id)));
    },

    // ---- services ----------------------------------------------------------------------------
    async listServices(db: Db, workspaceId: string, projectId?: string): Promise<ServiceRow[]> {
      return db
        .select()
        .from(t.services)
        .where(
          and(
            inWs(t.services, workspaceId),
            projectId === undefined ? undefined : eq(t.services.projectId, projectId),
          ),
        )
        .orderBy(asc(t.services.createdAt));
    },

    async getService(db: Db, workspaceId: string, id: string): Promise<ServiceRow | undefined> {
      const [row] = await db
        .select()
        .from(t.services)
        .where(and(inWs(t.services, workspaceId), eq(t.services.id, id)));
      return row;
    },

    async insertService(db: Db, row: ServiceRow) {
      await db.insert(t.services).values(row);
    },

    async updateService(
      db: Db,
      workspaceId: string,
      id: string,
      patch: Partial<
        Pick<
          ServiceRow,
          | "name"
          | "kind"
          | "driver"
          | "plan"
          | "restartPolicy"
          | "autoStart"
          | "limits"
          | "port"
          | "updatedAt"
        >
      >,
    ) {
      await db
        .update(t.services)
        .set(patch)
        .where(and(inWs(t.services, workspaceId), eq(t.services.id, id)));
    },

    /** Host ports already given to services (ports are a host-wide resource). */
    async allocatedPorts(db: Db): Promise<number[]> {
      const rows = await db
        .select({ port: t.services.port })
        .from(t.services)
        .where(isNotNull(t.services.port));
      return rows.map((r) => r.port).filter((p): p is number => p !== null);
    },

    // ---- deployments -------------------------------------------------------------------------
    async nextDeploymentNumber(db: Db, workspaceId: string, serviceId: string): Promise<number> {
      const [row] = await db
        .select({ n: max(t.deployments.number) })
        .from(t.deployments)
        .where(and(inWs(t.deployments, workspaceId), eq(t.deployments.serviceId, serviceId)));
      return Number(row?.n ?? 0) + 1;
    },

    async insertDeployment(db: Db, row: DeploymentRow) {
      await db.insert(t.deployments).values(row);
    },

    async updateDeployment(
      db: Db,
      workspaceId: string,
      id: string,
      patch: Partial<Pick<DeploymentRow, "state" | "error" | "startedAt" | "finishedAt">>,
    ) {
      await db
        .update(t.deployments)
        .set(patch)
        .where(and(inWs(t.deployments, workspaceId), eq(t.deployments.id, id)));
    },

    async getDeployment(
      db: Db,
      workspaceId: string,
      id: string,
    ): Promise<DeploymentRow | undefined> {
      const [row] = await db
        .select()
        .from(t.deployments)
        .where(and(inWs(t.deployments, workspaceId), eq(t.deployments.id, id)));
      return row;
    },

    /** Newest first. */
    async listDeployments(
      db: Db,
      workspaceId: string,
      serviceId: string,
      limit = 20,
    ): Promise<DeploymentRow[]> {
      return db
        .select()
        .from(t.deployments)
        .where(and(inWs(t.deployments, workspaceId), eq(t.deployments.serviceId, serviceId)))
        .orderBy(desc(t.deployments.number))
        .limit(limit);
    },

    /** Deployments in any of `states` (e.g. the live ones, to reconcile after a restart). */
    async deploymentsInState(
      db: Db,
      workspaceId: string,
      states: readonly string[],
    ): Promise<DeploymentRow[]> {
      return db
        .select()
        .from(t.deployments)
        .where(and(inWs(t.deployments, workspaceId), inArray(t.deployments.state, [...states])));
    },

    // ---- settings ----------------------------------------------------------------------------
    async listEnv(db: Db, workspaceId: string, serviceId: string): Promise<EnvVarRow[]> {
      return db
        .select()
        .from(t.envVars)
        .where(and(inWs(t.envVars, workspaceId), eq(t.envVars.serviceId, serviceId)))
        .orderBy(asc(t.envVars.key));
    },

    /** Replace all settings of a service (run inside `store.tx`). */
    async replaceEnv(db: Db, workspaceId: string, serviceId: string, rows: readonly EnvVarRow[]) {
      await db
        .delete(t.envVars)
        .where(and(inWs(t.envVars, workspaceId), eq(t.envVars.serviceId, serviceId)));
      if (rows.length > 0) await db.insert(t.envVars).values([...rows]);
    },

    // ---- tunnels -----------------------------------------------------------------------------
    async getTunnel(
      db: Db,
      workspaceId: string,
      serviceId: string,
    ): Promise<TunnelRow | undefined> {
      const [row] = await db
        .select()
        .from(t.tunnels)
        .where(and(inWs(t.tunnels, workspaceId), eq(t.tunnels.serviceId, serviceId)));
      return row;
    },

    async listTunnels(db: Db, workspaceId: string): Promise<TunnelRow[]> {
      return db.select().from(t.tunnels).where(inWs(t.tunnels, workspaceId));
    },

    /** One tunnel per service: replaces any previous one. */
    async saveTunnel(db: Db, row: TunnelRow) {
      await db
        .delete(t.tunnels)
        .where(and(inWs(t.tunnels, row.workspaceId), eq(t.tunnels.serviceId, row.serviceId)));
      await db.insert(t.tunnels).values(row);
    },

    async setTunnelEnabled(
      db: Db,
      workspaceId: string,
      serviceId: string,
      enabled: boolean,
      updatedAt: number,
    ) {
      await db
        .update(t.tunnels)
        .set({ enabled, updatedAt })
        .where(and(inWs(t.tunnels, workspaceId), eq(t.tunnels.serviceId, serviceId)));
    },

    async deleteTunnel(db: Db, workspaceId: string, serviceId: string) {
      await db
        .delete(t.tunnels)
        .where(and(inWs(t.tunnels, workspaceId), eq(t.tunnels.serviceId, serviceId)));
    },
  };
}

export type ProjectQueries = ReturnType<typeof projectQueries>;
