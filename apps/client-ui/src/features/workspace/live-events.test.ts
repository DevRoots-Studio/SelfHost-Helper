import { describe, expect, it } from "vitest";
import { deploymentsAtom, projectsAtom } from "../projects/atoms";
import { meAtom, membersAtom } from "./atoms";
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
      projectsAtom("c1"),
      meAtom("c1"),
      membersAtom("c1"),
    ]);
  });
});
