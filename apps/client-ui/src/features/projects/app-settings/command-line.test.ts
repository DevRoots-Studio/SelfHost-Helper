import { describe, expect, it } from "vitest";
import { fromLine, toLine } from "./command-line";

describe("fromLine", () => {
  it("splits on whitespace", () => {
    expect(fromLine("pnpm  run   build")).toEqual({ command: "pnpm", args: ["run", "build"] });
  });

  it("honors single and double quotes", () => {
    expect(fromLine(`node "my app/server.js" --name 'a b'`)).toEqual({
      command: "node",
      args: ["my app/server.js", "--name", "a b"],
    });
    expect(fromLine(`echo ""`)).toEqual({ command: "echo", args: [""] });
  });

  it("runs lines with shell features through a shell", () => {
    for (const line of [
      "npm run build && npm test",
      "a || b",
      "cat x | grep y",
      "echo hi > out.txt",
      "a; b",
      "echo $(date)",
      "echo `date`",
      "rm -rf dist/*",
    ]) {
      expect(fromLine(line), line).toEqual({ command: line, args: [], shell: true });
    }
  });

  it("keeps the previous step's cwd", () => {
    expect(fromLine("make", { command: "make", args: ["all"], cwd: "web" })).toEqual({
      command: "make",
      args: [],
      cwd: "web",
    });
    expect(fromLine("a && b", { command: "x", args: [], cwd: "web" })).toEqual({
      command: "a && b",
      args: [],
      shell: true,
      cwd: "web",
    });
  });

  it("gives the previous step back when the line is unchanged", () => {
    const previous = { command: "npm", args: ["ci"], cwd: "web", shell: false };
    expect(fromLine("npm ci", previous)).toBe(previous);
  });

  it("returns null for an empty line", () => {
    expect(fromLine("")).toBeNull();
    expect(fromLine("   ")).toBeNull();
  });
});

describe("toLine", () => {
  it("joins the command and arguments", () => {
    expect(toLine({ command: "npm", args: ["run", "start"] })).toBe("npm run start");
  });

  it("quotes arguments with spaces or quotes", () => {
    expect(toLine({ command: "node", args: ["my app.js"] })).toBe('node "my app.js"');
    expect(toLine({ command: "echo", args: [`it's here`] })).toBe(`echo "it's here"`);
    expect(toLine({ command: "echo", args: [`say "hi"`] })).toBe(`echo 'say "hi"'`);
    expect(toLine({ command: "echo", args: [""] })).toBe('echo ""');
  });

  it("shows a shell step as typed", () => {
    expect(toLine({ command: "a && b", args: [], shell: true })).toBe("a && b");
  });

  it("round-trips", () => {
    const steps = [
      { command: "npm", args: ["ci"] },
      { command: "node", args: ["my app/server.js", "--flag=a b", ""] },
      { command: "echo", args: [`it's "both"`] },
      { command: "make", args: [], cwd: "web" },
      { command: "a && b", args: [], shell: true },
    ];
    for (const step of steps) expect(fromLine(toLine(step), step), toLine(step)).toEqual(step);
    for (const step of steps) {
      const { cwd: _cwd, ...bare } = step;
      expect(fromLine(toLine(bare))).toEqual(bare);
    }
  });
});
