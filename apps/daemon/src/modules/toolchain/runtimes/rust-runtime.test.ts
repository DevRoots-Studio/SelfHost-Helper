import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUSTUP, cargoBin, isChannel, rustTarget } from "./rust-install.js";
import { RustRuntimeProvider, rustcVersion, type RustRunner } from "./rust-runtime.js";
import { Runtimes } from "./runtimes.js";

const silent = { signal: new AbortController().signal, log: () => {} };

describe("rustup", () => {
  it("is pinned with a checksum for every supported computer", () => {
    for (const [platform, arch] of [
      ["linux", "x64"],
      ["linux", "arm64"],
      ["darwin", "x64"],
      ["darwin", "arm64"],
      ["win32", "x64"],
      ["win32", "arm64"],
    ] as const) {
      expect(RUSTUP.sha256[rustTarget(platform, arch)]).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(() => rustTarget("aix", "ppc64")).toThrow(/aix ppc64/);
  });

  it("accepts only rustup channels as toolchains", () => {
    for (const ok of ["stable", "beta", "nightly", "1.82", "1.82.0", "nightly-2026-01-15"]) {
      expect(isChannel(ok)).toBe(true);
    }
    for (const bad of ["../x", "my-toolchain", "stable; rm -rf /", ""])
      expect(isChannel(bad)).toBe(false);
    expect(rustcVersion("rustc 1.91.1 (ed61e7d7e 2026-11-07)\n")).toBe("1.91.1");
  });
});

/** A local mirror with a fake rustup-init; a runner that acts like rustup without running it. */
describe("RustRuntimeProvider", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-rust-rt-"));
  const served: Record<string, Buffer> = {};
  const server = http.createServer((req, res) => {
    const body = served[req.url ?? ""];
    if (body === undefined) res.writeHead(404).end();
    else res.end(body);
  });
  let mirror = "";
  const target = rustTarget("linux", "x64");
  const init = Buffer.from("fake rustup-init");
  const rustup = { version: "1.29.3", sha256: { [target]: crypto.hash("sha256", init) } };

  /** Records calls; rustup-init creates `rustup`, `toolchain install` remembers the channel. */
  function fakeRustup(installed: string[] = []) {
    const calls: { file: string; args: readonly string[]; env: NodeJS.ProcessEnv }[] = [];
    const run: RustRunner = (file, args, { env }) => {
      calls.push({ file, args, env });
      const cargoHome = env.CARGO_HOME!;
      if (path.basename(file) === "rustup-init") {
        fs.mkdirSync(path.join(cargoHome, "bin"), { recursive: true });
        fs.writeFileSync(cargoBin(cargoHome, "rustup", "linux"), "rustup");
        return Promise.resolve("");
      }
      if (args[0] === "toolchain" && args[1] === "list") {
        return Promise.resolve(installed.map((c) => `${c}-${target}\n`).join(""));
      }
      if (args[0] === "toolchain" && args[1] === "install") {
        installed.push(String(args[2]));
        return Promise.resolve("");
      }
      if (args[0] === "run") return Promise.resolve("rustc 1.91.1 (ed61e7d7e 2026-11-07)\n");
      return Promise.reject(new Error(`unexpected ${file} ${args.join(" ")}`));
    };
    return { run, calls };
  }

  const provider = (dataDir: string, run: RustRunner) =>
    new RustRuntimeProvider({ dataDir, dist: mirror, rustup, platform: "linux", arch: "x64", run });

  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    mirror = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    served[`/archive/1.29.3/${target}/rustup-init`] = init;
  });
  afterAll(() => {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("sets up rustup and the toolchain in the data dir, then reuses them", async () => {
    const dataDir = path.join(tmp, "data-a");
    const app = path.join(tmp, "app");
    const { run, calls } = fakeRustup();
    const lines: string[] = [];
    const env = await provider(dataDir, run).ensure(
      { name: "rust", version: "stable", source: "managed" },
      { ...silent, log: (l) => lines.push(l), workdir: app },
    );
    const cargoHome = path.join(dataDir, "runtimes", "rust", "cargo");
    const rustupHome = path.join(dataDir, "runtimes", "rust", "rustup");
    expect(env).toMatchObject({ name: "rust", version: "1.91.1", source: "managed" });
    expect(lines).toEqual([
      "Downloading rustup 1.29.3…",
      "Setting up rustup…",
      "Getting Rust stable…",
    ]);
    // rustup-init: verified, run without touching PATH or installing a default toolchain.
    expect(calls[0]).toMatchObject({
      file: path.join(dataDir, "tools", "rustup", "1.29.3", "rustup-init"),
      args: ["-y", "-q", "--no-modify-path", "--profile", "minimal", "--default-toolchain", "none"],
      env: { RUSTUP_HOME: rustupHome, CARGO_HOME: cargoHome },
    });
    expect(calls.map((c) => c.args.slice(0, 3).join(" "))).toEqual([
      "-y -q --no-modify-path",
      "toolchain list",
      "toolchain install stable",
      "run stable rustc",
    ]);
    expect(env.env).toEqual({
      RUSTUP_HOME: rustupHome,
      CARGO_HOME: cargoHome,
      RUSTUP_AUTO_INSTALL: "0",
      RUSTUP_TOOLCHAIN: "stable",
    });
    expect(env.pathDirs).toEqual([path.join(cargoHome, "bin")]);
    expect(await env.resolve({ command: "cargo", args: ["build"] }, silent)).toEqual({
      command: cargoBin(cargoHome, "cargo", "linux"),
      args: ["build"],
    });
    expect(
      await env.resolve({ command: "./.selfhost/target/release/api", args: [] }, silent),
    ).toEqual({ command: path.join(app, ".selfhost", "target", "release", "api"), args: [] });

    // Set up now: no download, no install; only a look at what's there.
    lines.length = 0;
    const again = fakeRustup(["stable"]);
    await provider(dataDir, again.run).ensure(
      { name: "rust", version: "stable", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    expect(lines).toEqual([]);
    expect(again.calls.map((c) => c.args.slice(0, 2).join(" "))).toEqual([
      "toolchain list",
      "run stable",
    ]);
  });

  it("installs only rustup channels, and falls back to the computer's cargo", async () => {
    const dataDir = path.join(tmp, "data-b");
    const { run, calls } = fakeRustup();
    // Not a channel: built with stable instead of handing rustup a path or a name.
    await provider(dataDir, run).ensure(
      { name: "rust", version: "../evil", source: "managed" },
      silent,
    );
    expect(
      calls.some(
        (c) => c.args.join(" ") === "toolchain install stable --profile minimal --no-self-update",
      ),
    ).toBe(true);

    const broken: RustRunner = (file, args) =>
      file === "cargo" && args[0] === "--version"
        ? Promise.resolve("cargo 1.90.0 (840b83a10 2026-07-30)\n")
        : Promise.reject(new Error("no network"));
    const lines: string[] = [];
    const offline = new RustRuntimeProvider({
      dataDir: path.join(tmp, "data-c"),
      dist: "http://127.0.0.1:9",
      rustup,
      platform: "linux",
      arch: "x64",
      run: broken,
    });
    const env = await offline.ensure(
      { name: "rust", version: "stable", source: "managed" },
      { ...silent, log: (l) => lines.push(l) },
    );
    expect(env).toMatchObject({ version: "1.90.0", source: "system" });
    expect(lines.at(-1)).toMatch(/^Using the Rust 1\.90\.0 already on this computer/);

    const nothing = new RustRuntimeProvider({
      dataDir: path.join(tmp, "data-d"),
      dist: "http://127.0.0.1:9",
      rustup,
      platform: "linux",
      arch: "x64",
      run: () => Promise.reject(new Error("not found")),
    });
    await expect(
      nothing.ensure({ name: "rust", version: "stable", source: "managed" }, silent),
    ).rejects.toThrow(/Rust stable isn't available: .*Run the app in Docker/);
  });

  it("is reached through Runtimes by name", async () => {
    const runtimes = new Runtimes({ rust: provider(path.join(tmp, "data-e"), fakeRustup().run) });
    const env = await runtimes.ensure(
      { name: "rust", version: "stable", source: "managed" },
      silent,
    );
    expect(env.name).toBe("rust");
  });
});
