import type { DeploymentState, RuntimeStatus } from "../api/routers/projects.js";
import type { TunnelStatus } from "../api/routers/workbench.js";
import type { PermissionName } from "../permissions/permissions.js";

/**
 * Domain events (ADR-0023): what happened in the daemon, for its own modules and for clients.
 * Every event belongs to one workspace; `projectId` scopes it further when set.
 */
export interface DomainEvents {
  "project.changed": { projectId: string; change: "created" | "updated" | "removed" };
  /** The sidebar groups changed (created, renamed, reordered or deleted). */
  "category.changed": { categoryId: string; change: "created" | "updated" | "removed" };
  "service.status_changed": { projectId: string; serviceId: string; status: RuntimeStatus };
  "deployment.state_changed": {
    projectId: string;
    serviceId: string;
    deploymentId: string;
    number: number;
    state: DeploymentState;
    error: string | null;
  };
  "job.updated": {
    jobId: string;
    jobType: string;
    key: string | null;
    state: "queued" | "running" | "succeeded" | "failed" | "cancelled";
    progress: Record<string, unknown> | null;
    error: string | null;
  };
  /**
   * Who is in the workspace changed: a member joined, left or got other roles, a role or invite
   * changed, or a device was revoked. Says only what changed; clients reload what they show.
   */
  "team.changed": { change: "members" | "roles" | "invites" | "devices" };
  /**
   * A service's automatic deployments changed: their settings, or what the last check of the
   * remote or the last scheduled run found. Clients reload `automation.get`.
   */
  "automation.changed": { projectId: string; serviceId: string };
  /** An app's Cloudflare tunnel changed state (installing, online, failed, off…). */
  "tunnel.changed": { projectId: string; serviceId: string; state: TunnelStatus["state"] };
  /** The engine's remote access or Cloudflare tunnel changed state. */
  "remoteAccess.changed": { state: TunnelStatus["state"] };
}

export type DomainEventType = keyof DomainEvents;

export type DomainEvent = {
  [K in DomainEventType]: { type: K; workspaceId: string; at: number } & DomainEvents[K];
}[DomainEventType];

export type DomainEventOf<K extends DomainEventType> = Extract<DomainEvent, { type: K }>;

/**
 * What a member needs to receive each event (on the event's project when it has one). The
 * stream to clients drops events the member may not see (05-api-and-transport).
 */
export const EVENT_PERMISSIONS: Record<DomainEventType, PermissionName> = {
  "project.changed": "PROJECT_VIEW",
  "category.changed": "PROJECT_VIEW",
  "service.status_changed": "PROJECT_VIEW",
  "deployment.state_changed": "PROJECT_VIEW",
  "job.updated": "PROJECT_VIEW",
  "team.changed": "VIEW_WORKSPACE",
  "tunnel.changed": "PROJECT_VIEW",
  "remoteAccess.changed": "MANAGE_WORKSPACE",
  "automation.changed": "PROJECT_VIEW",
};
