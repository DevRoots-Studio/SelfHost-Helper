import * as Option from "effect/Option";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deepEqual, replaceEqualDeep } from "./equal";
import { remote } from "./remote";

describe("deepEqual", () => {
  it("compares JSON-like values structurally", () => {
    expect(deepEqual({ a: [1, { b: "x" }], c: null }, { c: null, a: [1, { b: "x" }] })).toBe(true);
    expect(deepEqual({ a: [1, 2] }, { a: [1, 3] })).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(deepEqual([1], { 0: 1 })).toBe(false);
  });
});

describe("replaceEqualDeep", () => {
  it("keeps unchanged parts of the previous value", () => {
    const prev = {
      apps: [
        { id: "a", s: 1 },
        { id: "b", s: 1 },
      ],
      at: 1,
    };
    const next = replaceEqualDeep(prev, {
      apps: [
        { id: "a", s: 1 },
        { id: "b", s: 2 },
      ],
      at: 1,
    });
    expect(next).not.toBe(prev);
    expect(next.apps[0]).toBe(prev.apps[0]);
    expect(next.apps[1]).toEqual({ id: "b", s: 2 });
    expect(replaceEqualDeep(prev, structuredClone(prev))).toBe(prev);
    expect(replaceEqualDeep([1, 2], [1])).toEqual([1]);
  });
});

describe("remote atoms", () => {
  afterEach(() => vi.useRealTimers());

  const flush = () => vi.advanceTimersByTimeAsync(0);

  it("publishes only changed values while polling, and stops when unobserved", async () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    let value = { status: "running", n: 1 };
    const load = vi.fn(async () => structuredClone(value));
    const atom = remote(load, { label: "test", refreshMs: 1000 });

    const seen: unknown[] = [];
    const unsubscribe = registry.subscribe(atom, (r) => seen.push(r), { immediate: true });
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(seen.map((r) => (r as AsyncResult.AsyncResult<unknown>)._tag)).toEqual([
      "Initial",
      "Success",
    ]);

    // Three polls with the same data: no new notifications.
    await vi.advanceTimersByTimeAsync(3000);
    expect(load).toHaveBeenCalledTimes(4);
    expect(seen).toHaveLength(2);

    value = { status: "stopped", n: 1 };
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen).toHaveLength(3);
    expect((seen[2] as AsyncResult.Success<unknown>).value).toEqual(value);

    unsubscribe();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(load).toHaveBeenCalledTimes(5);
  });

  it("tries a failed first load again soon, however rarely it polls", async () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    let up = false;
    const load = vi.fn(async () => {
      if (!up) throw new Error("daemon down");
      return "me";
    });
    const atom = remote(load, { label: "test", refreshMs: 60_000 });
    registry.subscribe(atom, () => {});
    await flush();
    expect(AsyncResult.isFailure(registry.get(atom))).toBe(true);
    up = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(AsyncResult.isSuccess(registry.get(atom))).toBe(true);
    await vi.advanceTimersByTimeAsync(50_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("keeps the last good value when a poll fails, and reports a repeated error once", async () => {
    vi.useFakeTimers();
    const registry = AtomRegistry.make();
    let fail = false;
    const atom = remote(
      async () => {
        if (fail) throw new Error("daemon down");
        return ["a"];
      },
      { label: "test", refreshMs: 1000 },
    );
    const seen: AsyncResult.AsyncResult<string[], unknown>[] = [];
    registry.subscribe(atom, (r) => seen.push(r));
    await flush();
    fail = true;
    await vi.advanceTimersByTimeAsync(3000);
    const failures = seen.filter(AsyncResult.isFailure);
    expect(failures).toHaveLength(1);
    expect(Option.getOrThrow(failures[0]!.previousSuccess).value).toEqual(["a"]);
  });
});
