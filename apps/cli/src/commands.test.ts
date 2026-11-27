import type { DaemonClient } from "@selfhost/client-sdk";
import { describe, expect, it } from "vitest";
import { pairCommand, statusCommand, type Output } from "./commands.js";

function capture(): Output & { lines: string[] } {
  const lines: string[] = [];
  return { lines, log: (l) => lines.push(l), error: (l) => lines.push(`ERR ${l}`) };
}

function fakeClient(hello: () => Promise<unknown>): DaemonClient {
  return { system: { hello } } as unknown as DaemonClient;
}

describe("selfhost status", () => {
  it("prints daemon details when running", async () => {
    const out = capture();
    const code = await statusCommand(
      fakeClient(async () => ({
        product: "selfhost-helper",
        daemonVersion: "1.2.3",
        apiVersion: { major: 1, minor: 0 },
        minApiMajor: 1,
        platform: { os: "linux", arch: "x64" },
        capabilities: [],
      })),
      out,
    );
    expect(code).toBe(0);
    expect(out.lines).toContain("Version:  1.2.3");
  });

  it("reports a stopped daemon with exit code 3", async () => {
    const out = capture();
    const code = await statusCommand(
      fakeClient(async () => {
        throw Object.assign(new Error("connect ENOENT"), { code: "ENOENT" });
      }),
      out,
    );
    expect(code).toBe(3);
    expect(out.lines[0]).toMatch(/not running/);
  });
});

describe("selfhost pair", () => {
  const client = (setupStatus: () => Promise<unknown>) =>
    ({ auth: { setupStatus } }) as unknown as DaemonClient;

  it("prints the setup code while no owner exists", async () => {
    const out = capture();
    const code = await pairCommand(
      client(async () => ({ ownerClaimed: false, setupCode: "ABCD-EFGH-JKMN" })),
      out,
    );
    expect(code).toBe(0);
    expect(out.lines).toContain("Owner setup code: ABCD-EFGH-JKMN");
  });

  it("explains when the daemon already has an owner", async () => {
    const out = capture();
    await pairCommand(
      client(async () => ({ ownerClaimed: true, setupCode: null })),
      out,
    );
    expect(out.lines.join("\n")).toMatch(/already has an owner/);
  });

  it("reports a stopped daemon with exit code 3", async () => {
    const out = capture();
    const code = await pairCommand(
      client(async () => {
        throw Object.assign(new Error("connect ENOENT"), { code: "ENOENT" });
      }),
      out,
    );
    expect(code).toBe(3);
  });
});
