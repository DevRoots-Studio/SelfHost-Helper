import { describe, expect, it } from "vitest";
import { count } from "./count";

describe("count", () => {
  it("picks the form from the plural rules", () => {
    expect(count(1, "change", "changes")).toBe("1 change");
    expect(count(0, "change", "changes")).toBe("0 changes");
    expect(count(2, "commit", "commits")).toBe("2 commits");
    expect(count(5000, "file", "files")).toBe(`${(5000).toLocaleString()} files`);
  });
});
