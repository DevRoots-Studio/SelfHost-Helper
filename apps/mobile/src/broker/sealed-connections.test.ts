import type { SavedConnection } from "@selfhost/client-sdk/broker-host";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SealedConnections } from "./sealed-connections.js";
import type { SecretStorePlugin } from "./secret-store.js";

const home: SavedConnection = {
  id: "c1",
  label: "Home",
  kind: "remote",
  endpoint: "https://api.example.com",
  workspaceId: "w",
  userId: "u",
  deviceId: "d",
};

function fakeStore(value: string | null = null) {
  const state = { value, writes: [] as string[] };
  const plugin: SecretStorePlugin = {
    read: async () => ({ value: state.value, lost: false }),
    write: async (options) => {
      await new Promise((r) => setTimeout(r, Math.random() * 5));
      state.value = options.value;
      state.writes.push(options.value);
    },
  };
  return { state, plugin };
}

afterEach(() => vi.restoreAllMocks());

describe("SealedConnections", () => {
  it("brings workspaces and their newest tokens back after a restart", async () => {
    const { plugin } = fakeStore();
    const store = new SealedConnections(plugin);
    await store.load();
    await store.save(home, "shr_1");
    // Not awaited one by one: the last one asked for is the one that stays.
    await Promise.all([
      store.rotate("c1", "shr_2"),
      store.update("c1", { label: "Attic" }),
      store.rotate("c1", "shr_3"),
    ]);

    const restarted = new SealedConnections(plugin);
    await restarted.load();
    expect(restarted.list()).toEqual([{ ...home, label: "Attic" }]);
    expect(restarted.refreshToken("c1")).toBe("shr_3");
  });

  it("never lists tokens", async () => {
    const store = new SealedConnections(fakeStore().plugin);
    await store.save(home, "shr_1");
    expect(JSON.stringify(store.list())).not.toContain("shr_1");
  });

  it("forgets a removed workspace, token included", async () => {
    const { plugin, state } = fakeStore();
    const store = new SealedConnections(plugin);
    await store.save(home, "shr_1");
    await store.remove("c1");
    expect(store.list()).toEqual([]);
    expect(state.value).not.toContain("shr_1");
    await store.rotate("c1", "shr_2"); // a refresh that was still under way
    expect(state.value).not.toContain("shr_2");
  });

  it("waits for a Keystore that can't answer yet instead of starting empty", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { plugin } = fakeStore(
      JSON.stringify({ version: 1, connections: [{ ...home, refreshToken: "shr_1" }] }),
    );
    vi.spyOn(plugin, "read").mockRejectedValueOnce(new Error("busy"));
    const store = new SealedConnections(plugin);
    await store.load();
    expect(store.refreshToken("c1")).toBe("shr_1");
  });
});
