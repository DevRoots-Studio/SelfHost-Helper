// Permission math (ADR-0009)
export * from "./authz/authz.js";

// Teams: default roles and the role hierarchy (07-identity-and-permissions)
export * from "./team/hierarchy.js";

// Deploy plans produced by detectors (09-detection-pipeline)
export * from "./deploy/plan.js";

// Automatic deployments: schedule math and push-to-deploy timing (ADR-0034, ADR-0048)
export * from "./automation/schedule.js";
export * from "./automation/git-watch.js";
export * from "./automation/webhook.js";
