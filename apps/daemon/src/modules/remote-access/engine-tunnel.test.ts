import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RemoteTunnelState } from "@selfhost/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SecretBox } from "../../core/secrets/secret-box.js";
import type { Cloudflared } from "../workbench/tunnels/cloudflared.js";
import { EngineTunnel } from "./engine-tunnel.js";

// Stands in for cloudflared: a Node script that prints what we append to a file, line by line,
// and exits when told to.
const FAKE = `
  const fs = require("node:fs");
  const file = process.env.FAKE_LOG;
  fs.appendFileSync(file + ".starts", "x");
  let seen = 0;
  setInterval(() => {
    const lines = fs.readFileSync(file, "utf8").split("\\n").filter(Boolean);
    for (const line of lines.slice(seen)) {
      if (line === "exit") process.exit(1);
      console.error(line);
    }
    seen = lines.length;
  }, 20);
`;

describe("EngineTunnel", () => {
  let dir: string;
  let log: string;
  let states: RemoteTunnelState[];
  let tunnel: EngineTunnel;
  let ensure: () => Promise<string>;
  let executable: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-engine-tunnel-"));
    log = path.join(dir, "log");
    fs.writeFileSync(log, "");
    const script = path.join(dir, "fake.cjs");
    fs.writeFileSync(script, FAKE);
    const windows = process.platform === "win32";
    executable = path.join(dir, windows ? "cloudflared.cmd" : "cloudflared");
    fs.writeFileSync(
      executable,
      windows
        ? `@"${process.execPath}" "${script}"\r\n`
        : `#!/bin/sh\nexec "${process.execPath}" "${script}"\n`,
      { mode: 0o755 },
    );
    vi.stubEnv("FAKE_LOG", log);
    states = [];
    ensure = async () => executable;
    const cloudflared = {
      ensure: () => ensure(),
      engineConfig: () => "engine.yml",
      quickConfig: () => "quick.yml",
    } as unknown as Cloudflared;
    tunnel = new EngineTunnel({
      cloudflared,
      secrets: {} as SecretBox,
      onStateChange: (s) => states.push(s),
      retryMs: 20,
    });
  });

  afterEach(async () => {
    tunnel.stop();
    vi.unstubAllEnvs();
    await vi.waitFor(() => fs.rmSync(dir, { recursive: true, force: true }), 5000);
  });

  const say = (...lines: string[]) => fs.appendFileSync(log, `${lines.join("\n")}\n`);
  const starts = () => {
    try {
      return fs.readFileSync(`${log}.starts`, "utf8").length;
    } catch {
      return 0;
    }
  };
  const start = () => tunnel.start({ mode: "token", originUrl: "https://127.0.0.1:1" });
  const until = (state: RemoteTunnelState) =>
    vi.waitFor(() => expect(tunnel.status().state).toBe(state), 8000);
  const UP = (n: number) => `INF Registered tunnel connection connIndex=${n}`;
  const DOWN = (n: number) => `WRN Connection terminated error="timeout" connIndex=${n}`;

  it("is online only while Cloudflare has a connection to it", async () => {
    start();
    await until("starting");
    say(UP(0), UP(1));
    await until("online");
    // One of two lost: still reachable.
    say(DOWN(0), "INF marker");
    await vi.waitFor(() => expect(tunnel.status().logs).toContain("INF marker"), 5000);
    expect(tunnel.status().state).toBe("online");
    say(DOWN(1));
    await until("starting");
    expect(tunnel.status().error).toMatch(/Lost the connection/);
    say(UP(1));
    await until("online");
    expect(tunnel.status().error).toBeNull();
  }, 20_000);

  it("keeps trying for as long as it takes", async () => {
    say("exit");
    start();
    // More often than the five tries it used to give up after.
    await vi.waitFor(() => expect(starts()).toBeGreaterThan(6), 15_000);
    fs.writeFileSync(log, `${UP(0)}\n`);
    await until("online");
  }, 30_000);

  it("tries again when cloudflared can't be found or downloaded", async () => {
    let tries = 0;
    ensure = async () => {
      if (++tries < 3) throw new Error("offline");
      return executable;
    };
    say(UP(0));
    start();
    await until("online");
    expect(states).toContain("failed");
    expect(tries).toBe(3);
  }, 20_000);

  it("stops at a token Cloudflare refuses, and says so", async () => {
    say("Provided Tunnel token is not valid.", "exit");
    start();
    await until("failed");
    expect(tunnel.status().error).toMatch(/didn't accept this tunnel's token/);
    await new Promise((r) => setTimeout(r, 300));
    expect(starts()).toBe(1);
  }, 20_000);

  it("doesn't hold an old refusal against a tunnel that connected since", async () => {
    say("Provided Tunnel token is not valid.", UP(0));
    start();
    await until("online");
    fs.appendFileSync(log, "exit\n");
    await vi.waitFor(() => expect(starts()).toBeGreaterThan(1), 8000);
  }, 20_000);

  it("reads cloudflared's plain log whatever the engine's environment asks for", async () => {
    vi.stubEnv("TUNNEL_LOG_OUTPUT", "json");
    fs.writeFileSync(
      path.join(dir, "fake.cjs"),
      `console.error("format=" + process.env.TUNNEL_LOG_OUTPUT); setInterval(() => {}, 1000);`,
    );
    start();
    await vi.waitFor(() => expect(tunnel.status().logs).toContain("format=undefined"), 8000);
  }, 20_000);
});
