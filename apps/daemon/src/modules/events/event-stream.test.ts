import { Permission, type DomainEvent } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { EventBus } from "../../core/events/event-bus.js";
import { streamEvents, visibleTo, type StreamViewer } from "./event-stream.js";

const member: StreamViewer = {
  workspaceId: "ws",
  isOwner: false,
  permissions: Permission.VIEW_WORKSPACE | Permission.PROJECT_VIEW,
};

async function take(it: AsyncGenerator<DomainEvent>, n: number): Promise<DomainEvent[]> {
  const out: DomainEvent[] = [];
  for await (const e of it) {
    out.push(e);
    if (out.length === n) break;
  }
  return out;
}

describe("event stream", () => {
  it("filters by workspace and permission", () => {
    const event = {
      type: "project.changed",
      workspaceId: "ws",
      at: 1,
      projectId: "p",
      change: "updated",
    } as const;
    expect(visibleTo(member, event)).toBe(true);
    expect(visibleTo(member, { ...event, workspaceId: "other" })).toBe(false);
    expect(visibleTo({ ...member, permissions: Permission.VIEW_WORKSPACE }, event)).toBe(false);
    expect(visibleTo({ ...member, permissions: 0n, isOwner: true }, event)).toBe(true);
  });

  it("yields visible events as they happen", async () => {
    const bus = new EventBus();
    const stream = streamEvents({ bus, viewer: member, recheck: async () => member });
    const received = take(stream, 2);
    await Promise.resolve();
    bus.emit("project.changed", "other", { projectId: "x", change: "created" });
    bus.emit("project.changed", "ws", { projectId: "a", change: "created" });
    bus.emit("project.changed", "ws", { projectId: "b", change: "removed" });
    expect((await received).map((e) => (e as { projectId: string }).projectId)).toEqual(["a", "b"]);
  });

  it("ends when the viewer is no longer allowed, or on abort", async () => {
    const bus = new EventBus();
    const gone = streamEvents({
      bus,
      viewer: member,
      recheck: async () => undefined,
      recheckMs: 10,
    });
    expect(await take(gone, 1)).toEqual([]);

    const controller = new AbortController();
    const aborted = streamEvents({
      bus,
      viewer: member,
      signal: controller.signal,
      recheck: async () => member,
    });
    const result = take(aborted, 1);
    setTimeout(() => controller.abort(), 10);
    expect(await result).toEqual([]);
  });

  it("disconnects a client that falls too far behind", async () => {
    const bus = new EventBus();
    const stream = streamEvents({
      bus,
      viewer: member,
      recheck: async () => member,
      maxBuffered: 2,
    });
    const first = stream.next(); // subscribes, then waits
    for (let i = 0; i < 5; i++)
      bus.emit("project.changed", "ws", { projectId: `p${i}`, change: "updated" });
    await bus.idle();
    // It ends instead of handing over a partial backlog: the client reconnects and reloads.
    expect(await first).toEqual({ done: true, value: undefined });
  });
});
