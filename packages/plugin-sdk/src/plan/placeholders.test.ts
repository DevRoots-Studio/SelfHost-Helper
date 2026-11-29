import { describe, expect, it } from "vitest";
import { fillPlaceholders, usesPlaceholders } from "./placeholders.js";

describe("plan placeholders", () => {
  it("fills the host and port, and leaves everything else alone", () => {
    expect(
      fillPlaceholders(["--bind", "${HOST}:${PORT}", "$HOME", "${OTHER}"], {
        host: "127.0.0.1",
        port: "4100",
      }),
    ).toEqual(["--bind", "127.0.0.1:4100", "$HOME", "${OTHER}"]);
    expect(usesPlaceholders(["main.py"])).toBe(false);
    expect(usesPlaceholders(["--port", "${PORT}"])).toBe(true);
  });

  it("refuses a port placeholder when the app has no port", () => {
    expect(() => fillPlaceholders(["${PORT}"], { host: "0.0.0.0", port: undefined })).toThrow(
      /no port/,
    );
    expect(fillPlaceholders(["${HOST}"], { host: "0.0.0.0", port: undefined })).toEqual([
      "0.0.0.0",
    ]);
  });
});
