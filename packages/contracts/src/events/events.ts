import type { DeploymentState, RuntimeStatus } from "../api/routers/projects.js";
import type { PermissionName } from "../permissions/permissions.js";

/**
 * Domain events (ADR-0023): what happened in the daemon, for its own modules and for clients.
 * Every event belongs to one workspace; `projectId` scopes it further when set.
 */
export interface DomainEvents {
  "project.changed": { projectId: string; change: "created" | "updated" | "removed" };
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
  "service.status_changed": "PROJECT_VIEW",
  "deployment.state_changed": "PROJECT_VIEW",
  "job.updated": "PROJECT_VIEW",
};
