import { describe, expect, it } from "vitest";
import { nearMatch } from "./search-panel";

describe("nearMatch", () => {
  it("keeps short lead-ins and drops indentation", () => {
    expect(nearMatch("    const port = 1;", [[10, 14]])).toEqual(["const port = 1;", [[6, 10]]]);
  });
  it("starts a long line shortly before the match", () => {
    const line =
      'require("http").createServer((q, s) => s.end("hi")).listen(process.env.PORT, () => console.log("listening on"));';
    const at = line.indexOf("listening");
    const [text, ranges] = nearMatch(line, [[at, at + 9]]);
    expect(text.startsWith("…")).toBe(true);
    expect(text.slice(ranges[0]![0], ranges[0]![1])).toBe("listening");
    expect(ranges[0]![0]).toBeLessThanOrEqual(17);
  });
});
