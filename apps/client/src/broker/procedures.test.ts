import { createDaemonClient } from "@selfhost/client-sdk";
import { describe, expect, it } from "vitest";
import { resolveProcedure } from "./procedures.js";

const client = createDaemonClient({ url: "http://daemon.invalid" });

describe("resolveProcedure", () => {
  it("finds procedures declared in the contract", () => {
    expect(resolveProcedure(client, ["members", "list"])).toBeTypeOf("function");
    expect(resolveProcedure(client, ["system", "hello"])).toBeTypeOf("function");
  });

  it.each([
    [["members"]],
    [["members", "nope"]],
    [["members", "list", "extra"]],
    [["__proto__", "constructor"]],
    [["constructor"]],
    [["members", "hasOwnProperty"]],
  ])("rejects %j", (path) => {
    expect(resolveProcedure(client, path)).toBeUndefined();
  });
});
