import type { DaemonClient } from "@selfhost/client-sdk";
import type { Toolchain } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { capture } from "./testing.js";
import { toolsCommand } from "./tools.js";

const toolchain: Toolchain = {
  checkedAt: 1,
  capabilities: [
    {
      id: "git",
      label: "Git",
      state: "available",
      source: "system",
      path: "/usr/bin/git",
      version: "2.47.1",
      fixes: [],
      checkedAt: 1,
    },
    {
      id: "docker.engine",
      label: "Docker engine",
      state: "missing",
      detail: "Docker is installed but not running",
      fixes: [{ kind: "start-service", service: "docker" }],
      checkedAt: 1,
    },
  ],
  features: [
    { id: "git", label: "Apps from Git", state: "ready", missing: [], fixes: [] },
    {
      id: "docker",
      label: "Docker apps",
      state: "unavailable",
      missing: ["docker.engine"],
      fixes: [{ kind: "start-service", service: "docker" }],
    },
  ],
};

describe("selfhost tools", () => {
  it("lists tools and features with what's missing", async () => {
    const calls: string[] = [];
    const client = {
      toolchain: {
        get: async () => (calls.push("get"), toolchain),
        refresh: async () => (calls.push("refresh"), toolchain),
      },
    } as unknown as DaemonClient;
    const out = capture();
    expect(await toolsCommand(client, out, { refresh: true })).toBe(0);
    expect(calls).toEqual(["refresh"]);
    expect(out.lines).toContain("  ✓ git            2.47.1   /usr/bin/git");
    expect(out.lines).toContain(
      "  ✗ docker.engine           Docker is installed but not running — start docker",
    );
    expect(out.lines).toContain("  ✗ Docker apps    needs docker.engine");
  });
});
