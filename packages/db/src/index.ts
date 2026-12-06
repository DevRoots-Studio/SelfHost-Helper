// Schemas (ADR-0007): one per dialect, kept identical by schema/schema-parity.test.ts
export * as sqliteSchema from "./schema/sqlite.js";
export * as pgSchema from "./schema/pg.js";

// Connection, dialect-neutral store and ids
export * from "./core/connection.js";
export * from "./core/store.js";
export * from "./core/ids.js";

// Workspace-scoped queries
export * from "./queries/identity.js";
export * from "./queries/team.js";
export * from "./queries/projects.js";
export * from "./queries/jobs.js";
export * from "./queries/automation.js";
export * from "./queries/metrics.js";
export * from "./queries/domains.js";
export * from "./queries/backup.js";
