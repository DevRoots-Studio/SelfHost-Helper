import { describe, expect, it } from "vitest";
import { devicesContract } from "./team.js";

describe("devices.list input", () => {
  it("parses the all flag from query strings without treating 'false' as true", async () => {
    const schema = devicesContract.list["~orpc"].inputSchema!;
    const parse = async (value: unknown) =>
      ((await schema["~standard"].validate(value)) as { value?: { all: boolean } }).value?.all;
    expect(await parse({ all: "false" })).toBe(false);
    expect(await parse({ all: "true" })).toBe(true);
    expect(await parse({ all: true })).toBe(true);
    expect(await parse({})).toBe(false);
  });
});
