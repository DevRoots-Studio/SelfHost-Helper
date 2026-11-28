import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { findExecutable, wellKnownDirs } from "./find-executable.js";
import { ToolError, classifyOutput, runTool } from "./tool-runner.js";

const node = process.execPath;

describe("findExecutable", () => {
  it("searches PATH, then well-known folders, with Windows extensions", () => {
    const files = new Set(["C:\\Tools\\git.EXE", "C:\\Program Files\\GitHub CLI\\gh.exe"]);
    const opts = {
      platform: "win32" as const,
      env: { Path: 'C:\\Windows;"C:\\Tools"', PATHEXT: ".EXE;.CMD" },
      extraDirs: ["C:\\Program Files\\GitHub CLI"],
      isFile: (f: string) => [...files].some((x) => x.toLowerCase() === f.toLowerCase()),
    };
    expect(findExecutable("git", opts)?.toLowerCase()).toBe("c:\\tools\\git.exe");
    expect(findExecutable("gh", opts)).toBe("C:\\Program Files\\GitHub CLI\\gh.exe");
    expect(findExecutable("docker", opts)).toBeUndefined();
  });

  it("finds tools outside a reduced PATH on macOS", () => {
    const found = findExecutable("git", {
      platform: "darwin",
      env: { PATH: "/usr/bin" },
      extraDirs: wellKnownDirs("darwin", {}, "/Users/ada"),
      isFile: (f) => f === "/opt/homebrew/bin/git",
    });
    expect(found).toBe("/opt/homebrew/bin/git");
  });
});

describe("runTool", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-tools-"));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it("passes arguments verbatim, without a shell", async () => {
    const tricky = "a b; echo $HOME && `x` | y";
    const result = await runTool(node, ["-e", "process.stdout.write(process.argv[1])", tricky]);
    expect(result).toMatchObject({ exitCode: 0, stdout: tricky, truncated: false });
  });

  it("returns non-zero exits with their output, and runs non-interactively", async () => {
    const result = await runTool(node, [
      "-e",
      "console.error(process.env.GIT_TERMINAL_PROMPT); process.exit(3)",
    ]);
    expect(result).toMatchObject({ exitCode: 3, stderr: "0\n" });
  });

  it("caps output, times out, cancels and reports missing tools", async () => {
    const big = await runTool(node, ["-e", "process.stdout.write('x'.repeat(5000))"], {
      maxOutputBytes: 100,
    });
    expect(big.stdout).toHaveLength(100);
    expect(big.truncated).toBe(true);

    const reason = (p: Promise<unknown>) =>
      p.then(
        () => "ok",
        (e: unknown) => (e instanceof ToolError ? e.reason : String(e)),
      );
    expect(
      await reason(runTool(node, ["-e", "setTimeout(() => {}, 10000)"], { timeoutMs: 200 })),
    ).toBe("timeout");
    const controller = new AbortController();
    const running = runTool(node, ["-e", "setTimeout(() => {}, 10000)"], {
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 100);
    expect(await reason(running)).toBe("cancelled");
    expect(await reason(runTool(path.join(tmp, "nope-not-here"), []))).toBe("not-found");
  });

  it.runIf(process.platform === "win32")(
    "runs .cmd files but refuses cmd.exe metacharacters",
    async () => {
      const script = path.join(tmp, "echo args.cmd");
      fs.writeFileSync(script, "@echo off\r\necho %~1^|%~2\r\n");
      const result = await runTool(script, ["hello world", "two"]);
      expect(result.stdout.trim()).toBe("hello world|two");
      await expect(runTool(script, ["a & calc"])).rejects.toThrow(/Refusing/);
    },
  );

  it("classifies common failures", () => {
    expect(classifyOutput("You are not logged into any GitHub hosts")).toBe("auth-required");
    expect(classifyOutput("fatal: could not resolve host: github.com")).toBe("network");
    expect(classifyOutput("permission denied while trying to connect")).toBe("permission");
    expect(classifyOutput("something else")).toBeUndefined();
  });
});
