import type { DomainEvent } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { EventBus } from "./event-bus.js";

describe("EventBus", () => {
  it("delivers typed events to type and catch-all subscribers, after emit returns", async () => {
    const bus = new EventBus({ now: () => 42 });
    const seen: string[] = [];
    bus.on("project.changed", (e) => void seen.push(`typed:${e.projectId}:${e.change}`));
    bus.onAny((e) => void seen.push(`any:${e.type}`));
    bus.emit("project.changed", "ws", { projectId: "p1", change: "created" });
    expect(seen).toEqual([]);
    await bus.idle();
    expect(seen).toEqual(["typed:p1:created", "any:project.changed"]);
  });

  it("isolates failing subscribers and supports unsubscribing", async () => {
    const errors: [unknown, DomainEvent][] = [];
    const bus = new EventBus({ onError: (e, ev) => errors.push([e, ev]) });
    let calls = 0;
    bus.on("project.changed", () => {
      throw new Error("boom");
    });
    const off = bus.on("project.changed", () => void calls++);
    bus.emit("project.changed", "ws", { projectId: "p", change: "updated" });
    await bus.idle();
    off();
    bus.emit("project.changed", "ws", { projectId: "p", change: "updated" });
    await bus.idle();
    expect(calls).toBe(1);
    expect(errors).toHaveLength(2);
    expect(errors[0]![1]).toMatchObject({ type: "project.changed", workspaceId: "ws" });
  });
});
