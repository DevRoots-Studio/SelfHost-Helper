import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DaemonClient } from "@selfhost/client-sdk";
import { afterEach, describe, expect, it } from "vitest";
import { capture } from "./commands/testing.js";
import { runCli } from "./run.js";
import type { TransportFactory } from "./session/client.js";

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-cli-run-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("runCli router", () => {
  it("handles --version, --help, per-command help, and unknown commands", async () => {
    const out = capture();
    expect(await runCli(["--version"], "2.0.0", { out })).toBe(0);
    expect(out.lines).toEqual(["2.0.0"]);

    out.lines.length = 0;
    expect(await runCli(["--help"], "2.0.0", { out })).toBe(0);
    expect(out.lines.join("\n")).toContain("SelfHost Helper command-line client");

    out.lines.length = 0;
    expect(await runCli(["apps", "--help"], "2.0.0", { out })).toBe(0);
    expect(out.lines.join("\n")).toContain("selfhost apps");

    out.lines.length = 0;
    expect(await runCli(["help", "git"], "2.0.0", { out })).toBe(0);
    expect(out.lines.join("\n")).toContain("selfhost git");

    out.lines.length = 0;
    expect(await runCli(["nope"], "2.0.0", { out, configDir: tempDir(), keychain: null })).toBe(1);
    expect(out.lines[0]).toContain('Unknown command "nope"');
  });

  it("supports --json and command aliases end-to-end", async () => {
    const out = capture();
    const transport: TransportFactory = {
      defaultPipePath: () => "/tmp/test.sock",
      createLocal: () =>
        ({
          system: {
            hello: async () => ({
              product: "selfhost-helper",
              daemonVersion: "1.2.0",
              apiVersion: { major: 1, minor: 0 },
              minApiMajor: 1,
              platform: { os: "linux", arch: "x64" },
              capabilities: [],
            }),
          },
        }) as unknown as DaemonClient,
      createRemote: () => {
        throw new Error("unused");
      },
    };
    const code = await runCli(["status", "--json"], "1.2.0", {
      out,
      configDir: tempDir(),
      keychain: null,
      transport,
    });
    expect(code).toBe(0);
    expect(JSON.parse(out.lines.join("\n"))).toMatchObject({ daemonVersion: "1.2.0" });
  });
});
