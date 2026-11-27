import { describe, expect, it } from "vitest";
import {
  ALL_PERMISSIONS,
  DANGEROUS_PERMISSIONS,
  Permission,
  RESERVED_BITS,
  hasAll,
  parsePermissions,
  permissionNames,
  permissionsOf,
  serializePermissions,
} from "./permissions.js";

describe("permission registry", () => {
  it("is append-only (bit positions are frozen)", () => {
    // If this snapshot changes, you are renumbering a released permission. Don't.
    // Adding a new permission is fine: update the snapshot with `vitest -u` in the same PR.
    const positions = Object.fromEntries(
      Object.entries(Permission).map(([name, bit]) => [name, bit.toString(2).length - 1]),
    );
    expect(positions).toMatchSnapshot();
  });

  it("assigns exactly one bit per permission", () => {
    for (const bit of Object.values(Permission)) {
      expect(bit > 0n && (bit & (bit - 1n)) === 0n).toBe(true);
    }
  });

  it("never reuses a bit", () => {
    const bits = [...Object.values(Permission), ...RESERVED_BITS];
    expect(new Set(bits).size).toBe(bits.length);
  });

  it("only lists known permissions as dangerous", () => {
    for (const name of DANGEROUS_PERMISSIONS) expect(Permission[name]).toBeDefined();
  });
});

describe("permission helpers", () => {
  it("combines and checks bits", () => {
    const bits = permissionsOf("PROJECT_VIEW", "LOGS_VIEW");
    expect(hasAll(bits, Permission.PROJECT_VIEW)).toBe(true);
    expect(hasAll(bits, permissionsOf("PROJECT_VIEW", "TERMINAL_OPEN"))).toBe(false);
    expect(permissionNames(bits)).toEqual(["PROJECT_VIEW", "LOGS_VIEW"]);
  });

  it("ignores unknown bits from newer daemons", () => {
    expect(permissionNames((1n << 120n) | Permission.GIT_READ)).toEqual(["GIT_READ"]);
  });

  it("round-trips the decimal wire format beyond 64 bits", () => {
    const bits = ALL_PERMISSIONS | (1n << 100n);
    expect(parsePermissions(serializePermissions(bits))).toBe(bits);
  });

  it("rejects malformed bitfields", () => {
    for (const bad of ["", "-1", "01", "1.5", "0x10", " 5"]) {
      expect(() => parsePermissions(bad)).toThrow(TypeError);
    }
  });
});
