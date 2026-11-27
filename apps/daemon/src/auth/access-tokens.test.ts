import { SetupCodeSchema } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { ACCESS_TOKEN_TTL_MS, AccessTokens } from "./access-tokens.js";
import { generateShortCode, generateToken, hashSecret } from "./secrets.js";

const alice = { workspaceId: "w", userId: "u1", deviceId: "d1" };
const bob = { workspaceId: "w", userId: "u2", deviceId: "d2" };

describe("secrets", () => {
  it("generates setup codes the contract accepts", () => {
    for (let i = 0; i < 200; i++) {
      const code = generateShortCode();
      expect(SetupCodeSchema.parse(code)).toBe(code);
    }
  });

  it("generates distinct, prefixed tokens", () => {
    expect(generateToken("access")).toMatch(/^sha_[A-Za-z0-9_-]{43}$/);
    expect(generateToken("refresh")).toMatch(/^shr_[A-Za-z0-9_-]{43}$/);
    expect(generateToken("refresh")).not.toBe(generateToken("refresh"));
  });

  it("hashes deterministically", () => {
    expect(hashSecret("x")).toBe(hashSecret("x"));
    expect(hashSecret("x")).not.toBe(hashSecret("y"));
  });
});

describe("AccessTokens", () => {
  it("resolves an issued token to its principal", () => {
    const tokens = new AccessTokens();
    const { token } = tokens.issue(alice);
    expect(tokens.verify(token)).toEqual(alice);
    expect(tokens.verify("sha_unknown")).toBeUndefined();
  });

  it("expires tokens", () => {
    let now = 1000;
    const tokens = new AccessTokens(() => now);
    const { token, expiresAt } = tokens.issue(alice);
    expect(expiresAt).toBe(1000 + ACCESS_TOKEN_TTL_MS);
    now = expiresAt;
    expect(tokens.verify(token)).toBeUndefined();
  });

  it("revokes only the given device", () => {
    const tokens = new AccessTokens();
    const a = tokens.issue(alice).token;
    const b = tokens.issue(bob).token;
    tokens.revokeDevice("d1");
    expect(tokens.verify(a)).toBeUndefined();
    expect(tokens.verify(b)).toEqual(bob);
  });

  it("revokes every device of a user", () => {
    const tokens = new AccessTokens();
    const a1 = tokens.issue(alice).token;
    const a2 = tokens.issue({ ...alice, deviceId: "d3" }).token;
    const b = tokens.issue(bob).token;
    tokens.revokeUser("u1");
    expect(tokens.verify(a1)).toBeUndefined();
    expect(tokens.verify(a2)).toBeUndefined();
    expect(tokens.verify(b)).toEqual(bob);
  });

  it("sweeps expired tokens so memory stays bounded", () => {
    let now = 0;
    const tokens = new AccessTokens(() => now);
    tokens.issue(alice);
    tokens.issue(alice);
    now = ACCESS_TOKEN_TTL_MS;
    tokens.issue(bob);
    expect(tokens.size).toBe(1);
  });
});
