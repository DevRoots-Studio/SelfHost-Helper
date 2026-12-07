import { isContractProcedure } from "@orpc/contract";
import { describe, expect, it } from "vitest";
import { contract } from "./contract.js";
import type { ProcedureMeta } from "./meta.js";
import { Permission } from "../permissions/permissions.js";

function collectProcedures(router: object, path: string[] = []): [string, ProcedureMeta][] {
  return Object.entries(router).flatMap(([key, value]) => {
    if (isContractProcedure(value)) return [[[...path, key].join("."), value["~orpc"].meta]];
    if (value && typeof value === "object") return collectProcedures(value, [...path, key]);
    return [];
  });
}

const procedures = collectProcedures(contract);

describe("daemon contract", () => {
  it("has procedures", () => {
    expect(procedures.length).toBeGreaterThan(0);
  });

  it.each(procedures)("%s declares its access rule", (_path, meta) => {
    expect(meta.access).toBeDefined();
    if (meta.access?.kind === "permission") {
      expect(meta.access.permissions.length).toBeGreaterThan(0);
      for (const name of meta.access.permissions) expect(Permission[name]).toBeDefined();
    }
  });

  it("keeps public procedures to an explicit allowlist", () => {
    const publicOnes = procedures.filter(([, m]) => m.access?.kind === "public").map(([p]) => p);
    expect(publicOnes).toEqual([
      "system.hello",
      "auth.redeemSetup",
      "auth.refresh",
      "invites.redeem",
    ]);
  });

  it("keeps local-only procedures to an explicit allowlist", () => {
    const localOnes = procedures.filter(([, m]) => m.access?.kind === "local").map(([p]) => p);
    // signInLocally: the owner signs in again on the engine's own computer (ADR-0039).
    // shutdown: the updated app stops the engine from before the update (ADR-0058).
    expect(localOnes).toEqual(["system.shutdown", "auth.setupStatus", "auth.signInLocally"]);
  });
});
