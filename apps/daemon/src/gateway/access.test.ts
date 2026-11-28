import { ORPCError } from "@orpc/server";
import { Permission, type Access } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { authorize, type Authenticator, type Transport } from "./access.js";

const principal = { workspaceId: "w", userId: "u", deviceId: "d" };

function authWith(permissions: bigint, isOwner = false): Authenticator {
  return {
    authenticate: (token) => (token === "good" ? principal : undefined),
    permissionsOf: async () => ({ isOwner, permissions }),
  };
}

const ctx = (authorization?: string, transport: Transport = "network") => ({
  transport,
  authorization,
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

const viewer = authWith(Permission.VIEW_WORKSPACE);
const needsMembers: Access = {
  kind: "permission",
  permissions: ["MANAGE_MEMBERS"],
  scope: "workspace",
};

describe("authorize", () => {
  it("denies procedures without an access rule", async () => {
    expect(await codeOf(authorize(undefined, ctx("Bearer good"), viewer))).toBe("FORBIDDEN");
  });

  it("lets anyone call public procedures", async () => {
    expect(await authorize({ kind: "public" }, ctx(), viewer)).toBeUndefined();
  });

  it("allows local procedures only over the local transport", async () => {
    expect(await codeOf(authorize({ kind: "local" }, ctx(undefined, "local"), viewer))).toBe("OK");
    // A valid token does not make a network call local.
    expect(await codeOf(authorize({ kind: "local" }, ctx("Bearer good"), viewer))).toBe(
      "FORBIDDEN",
    );
  });

  it.each([undefined, "", "good", "Basic good", "Bearer", "Bearer bad"])(
    "rejects authorization header %j",
    async (header) => {
      expect(await codeOf(authorize({ kind: "authenticated" }, ctx(header), viewer))).toBe(
        "UNAUTHORIZED",
      );
    },
  );

  it("does not treat the local transport as authentication", async () => {
    expect(
      await codeOf(authorize({ kind: "authenticated" }, ctx(undefined, "local"), viewer)),
    ).toBe("UNAUTHORIZED");
  });

  it("resolves the caller for authenticated procedures", async () => {
    expect(await authorize({ kind: "authenticated" }, ctx("bearer good"), viewer)).toEqual({
      ...principal,
      isOwner: false,
      permissions: Permission.VIEW_WORKSPACE,
    });
  });

  it("lets unsigned local callers through only where a rule allows it", async () => {
    const facts: Access = { ...needsMembers, allowLocal: true };
    expect(await authorize(facts, ctx(undefined, "local"), viewer)).toBeUndefined();
    expect(await codeOf(authorize(facts, ctx(undefined, "network"), viewer))).toBe("UNAUTHORIZED");
    expect(await codeOf(authorize(needsMembers, ctx(undefined, "local"), viewer))).toBe(
      "UNAUTHORIZED",
    );
    // A token is still checked when one is sent, even locally.
    expect(await codeOf(authorize(facts, ctx("Bearer good", "local"), viewer))).toBe("FORBIDDEN");
  });

  it("requires every listed permission", async () => {
    expect(await codeOf(authorize(needsMembers, ctx("Bearer good"), viewer))).toBe("FORBIDDEN");
    const manager = authWith(Permission.VIEW_WORKSPACE | Permission.MANAGE_MEMBERS);
    expect(await codeOf(authorize(needsMembers, ctx("Bearer good"), manager))).toBe("OK");
  });
});
