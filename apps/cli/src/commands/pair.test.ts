import type { DaemonClient } from "@selfhost/client-sdk";
import { describe, expect, it } from "vitest";
import { pairCommand } from "./pair.js";
import { capture } from "./testing.js";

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
