import { runCli } from "@selfhost/cli/run";
import { describe, expect, it } from "vitest";
import { checkArgs } from "./command-args.js";

const OWN = ["install", "uninstall", "update", "start", "stop", "serve"];

describe("checkArgs", () => {
  it.each(OWN)("%s --help shows help instead of running", async (command) => {
    expect(checkArgs(command, ["--help"])).toEqual({ do: "help" });
    expect(checkArgs(command, ["--check", "-h"])).toEqual({ do: "help" });
    const lines: string[] = [];
    const out = { log: (l: string) => lines.push(l), error: (l: string) => lines.push(l) };
    expect(await runCli([command, "--help"], "1.0.0", { out })).toBe(0);
    expect(lines[0]).toMatch(new RegExp(`^selfhost ${command} — `));
  });

  it.each(OWN)("%s runs on its own", (command) => {
    expect(checkArgs(command, [])).toEqual({ do: "run" });
  });

  it("refuses what a command doesn't take", () => {
    expect(checkArgs("uninstall", ["--dry-run"])).toMatchObject({
      do: "refuse",
      message: expect.stringContaining("--dry-run"),
    });
    expect(checkArgs("install", ["--check"])).toMatchObject({ do: "refuse" });
    expect(checkArgs("update", ["--check"])).toEqual({ do: "run" });
  });

  it("leaves every other command to the command line", () => {
    expect(checkArgs("apps", ["--help"])).toEqual({ do: "run" });
    expect(checkArgs(undefined, [])).toEqual({ do: "run" });
  });
});
