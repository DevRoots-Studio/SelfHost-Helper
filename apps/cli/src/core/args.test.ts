import { describe, expect, it } from "vitest";
import {
  extractGlobalFlags,
  parseBoolString,
  parseIntOption,
  parseOptions,
  UsageError,
} from "./args.js";

describe("extractGlobalFlags", () => {
  it("extracts global flags anywhere before --", () => {
    const { globals, rest } = extractGlobalFlags([
      "apps",
      "--json",
      "-w",
      "vps",
      "list",
      "--pipe=/tmp/p.sock",
      "--",
      "--json",
    ]);
    expect(globals).toEqual({
      help: false,
      version: false,
      json: true,
      noColor: false,
      workspace: "vps",
      pipe: "/tmp/p.sock",
    });
    expect(rest).toEqual(["apps", "list", "--", "--json"]);
  });

  it("throws when a value flag is missing its argument", () => {
    expect(() => extractGlobalFlags(["-w"])).toThrow(UsageError);
    expect(() => extractGlobalFlags(["--pipe"])).toThrow(UsageError);
  });
});

describe("parseOptions", () => {
  it("parses strings, booleans, multiples, negation, short flags, and passthrough", () => {
    const parsed = parseOptions(
      [
        "my-app",
        "-f",
        "--no-deploy",
        "--env",
        "A=1",
        "--env=B=2",
        "--limit=50",
        "--",
        "extra",
        "--flag",
      ],
      {
        follow: { type: "boolean", short: "f" },
        deploy: { type: "boolean" },
        env: { type: "string", multiple: true },
        limit: { type: "string" },
      },
    );
    expect(parsed.positionals).toEqual(["my-app"]);
    expect(parsed.options).toEqual({
      follow: true,
      deploy: false,
      env: ["A=1", "B=2"],
      limit: "50",
    });
    expect(parsed.passthrough).toEqual(["extra", "--flag"]);
  });

  it("rejects unknown flags unless allowUnknown is set", () => {
    expect(() => parseOptions(["--nope"], {})).toThrow(UsageError);
    const allowed = parseOptions(["--nope", "val"], {}, { allowUnknown: true });
    expect(allowed.positionals).toEqual(["--nope", "val"]);
  });
});

describe("value helpers", () => {
  it("validates integer options with bounds", () => {
    expect(parseIntOption("42", "--limit", { min: 1, max: 100 })).toBe(42);
    expect(() => parseIntOption("0", "--limit", { min: 1 })).toThrow(UsageError);
    expect(() => parseIntOption("abc", "--limit")).toThrow(UsageError);
  });

  it("parses booleans cleanly", () => {
    expect(parseBoolString("true", "--autostart")).toBe(true);
    expect(parseBoolString("off", "--autostart")).toBe(false);
    expect(() => parseBoolString("maybe", "--autostart")).toThrow(UsageError);
  });
});
