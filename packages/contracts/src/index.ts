// API contract (05-api-and-transport)
export * from "./api/contract.js";
export * from "./api/meta.js";
export * from "./api/version.js";
export * from "./api/routers/system.js";
export * from "./api/routers/auth.js";
export * from "./api/routers/team.js";
export * from "./api/routers/projects.js";
export * from "./api/routers/automation.js";
export * from "./api/routers/workbench.js";
export * from "./api/routers/git.js";
export * from "./api/routers/events.js";
export * from "./api/routers/remote-access.js";
export * from "./api/routers/logs.js";
export * from "./api/routers/onboarding.js";
export * from "./api/routers/domains.js";
export * from "./api/routers/backups.js";
export * from "./api/routers/toolchain.js";

// Deploy plans produced by detectors (09-detection-pipeline)
export * from "./deploy/plan.js";
export * from "./deploy/runtime-choices.js";
export * from "./deploy/source.js";

// Domain events (ADR-0023)
export * from "./events/events.js";

// Permissions (ADR-0009)
export * from "./permissions/permissions.js";

// Platform conventions shared by daemon, client and CLI
export * from "./platform/data-dir.js";
export * from "./platform/local-endpoint.js";
export * from "./platform/invite-link.js";
export * from "./platform/subdomains.js";
export * from "./databases/catalogue.js";
