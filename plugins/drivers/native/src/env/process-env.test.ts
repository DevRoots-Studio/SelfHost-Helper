import { describe, expect, it } from "vitest";
import { definedEnv, withPath } from "./process-env.js";

describe("withPath", () => {
  it("folds Windows' Path into one PATH with the new dirs first", () => {
    expect(withPath({ Path: "C:\\Windows;C:\\bin", HOME: "h" }, ["D:\\node"], ";")).toEqual({
      HOME: "h",
      PATH: "D:\\node;C:\\Windows;C:\\bin",
    });
  });

  it("works when there is no PATH yet", () => {
    expect(withPath({}, ["/opt/node/bin"], ":")).toEqual({ PATH: "/opt/node/bin" });
  });
});

describe("definedEnv", () => {
  it("drops undefined values", () => {
    expect(definedEnv({ A: "1", B: undefined })).toEqual({ A: "1" });
  });
});
