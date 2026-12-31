import { describe, expect, it } from "vitest";
import { deploymentsAtom, projectsAtom, tunnelAtom } from "../projects/atoms";
import { auditAtom, devicesAtom, invitesAtom, meAtom, membersAtom, rolesAtom } from "./atoms";
import { categoriesAtom } from "../shell/sidebar-state";
import { remoteAccessAtom, workspaceDomainsAtom } from "../settings/sections/remote-access";
import { connectionsAtom } from "../../lib/broker/atoms";
import { atomsFor } from "./live-events";

describe("live events", () => {
  it("reloads the app list when an app or its status changes", () => {
    const status = atomsFor("c1", {
      type: "service.status_changed",
      workspaceId: "w",
      at: 1,
      projectId: "p",
      serviceId: "s",
      status: "running",
    });
    expect(status).toEqual([projectsAtom("c1")]);
  });

  it("reloads the service's deployments when one changes state", () => {
    const atoms = atomsFor("c1", {
      type: "deployment.state_changed",
      workspaceId: "w",
      at: 1,
      projectId: "p",
      serviceId: "s1",
      deploymentId: "d",
      number: 2,
      state: "running",
      error: null,
    });
    expect(atoms).toContain(deploymentsAtom("c1:s1"));
  });

  it("reloads everything shown after a reconnect, since events may have been missed", () => {
    expect(atomsFor("c1", { type: "stream.connected", at: 1 })).toEqual([
      connectionsAtom,
      projectsAtom("c1"),
      meAtom("c1"),
      membersAtom("c1"),
      rolesAtom("c1"),
      invitesAtom("c1"),
      categoriesAtom("c1"),
      workspaceDomainsAtom("c1"),
    ]);
  });

  it("reloads the team pages when the team changes", () => {
    const team = (change: "members" | "roles" | "invites" | "devices") =>
      atomsFor("c1", { type: "team.changed", workspaceId: "w", at: 1, change });
    // My own roles may be what changed, and with them what I may do.
    expect(team("members")).toEqual([membersAtom("c1"), meAtom("c1"), auditAtom("c1")]);
    expect(team("roles")).toEqual([rolesAtom("c1"), meAtom("c1"), auditAtom("c1")]);
    expect(team("invites")).toEqual([invitesAtom("c1"), auditAtom("c1")]);
    expect(team("devices")).toEqual([
      devicesAtom("c1:all"),
      devicesAtom("c1:mine"),
      auditAtom("c1"),
    ]);
  });

  it("reloads an app's tunnel when it changes state", () => {
    expect(
      atomsFor("c1", {
        type: "tunnel.changed",
        workspaceId: "w",
        at: 1,
        projectId: "p",
        serviceId: "s1",
        state: "online",
      }),
    ).toEqual([tunnelAtom("c1:s1")]);
  });

  it("reloads remote access and workspace domains when remoteAccess changes", () => {
    expect(
      atomsFor("c1", {
        type: "remoteAccess.changed",
        workspaceId: "w",
        at: 1,
        state: "online",
      }),
    ).toEqual([remoteAccessAtom("c1"), workspaceDomainsAtom("c1")]);
  });
});
