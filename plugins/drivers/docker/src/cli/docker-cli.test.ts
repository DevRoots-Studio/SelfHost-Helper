import { describe, expect, it } from "vitest";
import { createDockerCli } from "./docker-cli.js";

// `node` stands in for `docker`: the arguments are a script for it.
const cli = createDockerCli(process.execPath);

describe("docker command line", () => {
  it("returns the output and exit code", async () => {
    const result = await cli.run([
      "-e",
      "console.log('one'); console.error('two'); process.exit(3)",
    ]);
    expect(result).toEqual({ exitCode: 3, stdout: "one", stderr: "two" });
  });

  it("doesn't hang when something docker started keeps its output open", async () => {
    // A child that outlives the command and holds its stdout and stderr.
    const script = [
      "const { spawn } = require('node:child_process');",
      "spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], { stdio: 'inherit', detached: true }).unref();",
      "console.log('done');",
    ].join(" ");
    const started = Date.now();
    const result = await cli.run(["-e", script]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe("done");
    expect(Date.now() - started).toBeLessThan(5000);
  }, 15_000);

  it("stops a command that takes too long", async () => {
    await expect(
      cli.run(["-e", "setTimeout(() => {}, 10000)", "logs"], { timeoutMs: 300 }),
    ).rejects.toThrow(/took too long/);
  });
});
