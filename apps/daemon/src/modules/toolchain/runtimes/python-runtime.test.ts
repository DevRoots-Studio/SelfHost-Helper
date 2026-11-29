import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { RuntimeProvider } from "@selfhost/plugin-sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PythonRuntimeProvider, venvBin, type UvRunner } from "./python-runtime.js";
import { Runtimes } from "./runtimes.js";
import { uvAsset, uvExecutable } from "./uv-install.js";

const UV = "0.99.0";
const silent = { signal: new AbortController().signal, log: () => {} };
const python312 = { name: "python", version: "3.12", source: "managed" as const };

describe("uv releases", () => {
  it("names the release asset for each computer", () => {
    expect(uvAsset("linux", "x64")).toBe("uv-x86_64-unknown-linux-gnu.tar.gz");
    expect(uvAsset("darwin", "arm64")).toBe("uv-aarch64-apple-darwin.tar.gz");
    expect(uvAsset("win32", "x64")).toBe("uv-x86_64-pc-windows-msvc.zip");
    expect(() => uvAsset("aix", "ppc64")).toThrow(/aix ppc64/);
  });
});

/**
 * A local mirror serving a fake uv release in the real layout, and a fake uv that answers the
 * few commands the provider runs. The real thing runs in scripts/full.mjs.
 */
describe("PythonRuntimeProvider", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-python-rt-"));
  const asset = uvAsset(process.platform, process.arch);
  let served: Record<string, Buffer | string> = {};
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url ?? "");
    const body = served[req.url ?? ""];
    if (body === undefined) res.writeHead(404).end();
    else res.end(body);
  });
  let mirror = "";

  function buildArchive(): Buffer {
    const staging = path.join(tmp, "staging");
    const folder = asset.replace(/\.(tar\.gz|zip)$/, "");
    // Linux/macOS archives nest uv in a folder; the Windows zip has it at the top.
    const inside = process.platform === "win32" ? staging : path.join(staging, folder);
    fs.mkdirSync(inside, { recursive: true });
    fs.writeFileSync(uvExecutable(inside), "fake uv");
    const out = path.join(tmp, asset);
    const tar =
      process.platform === "win32"
        ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
        : "tar";
    const format = process.platform === "win32" ? ["-a", "-cf"] : ["-czf"];
    const entry = process.platform === "win32" ? path.basename(uvExecutable(inside)) : folder;
    execFileSync(tar, [...format, out, "-C", staging, entry]);
    return fs.readFileSync(out);
  }

  /** What the fake uv knows: installable versions (online) and already installed ones. */
  interface FakeUv {
    online: boolean;
    managed: Record<string, string>;
    system?: string;
    calls: { args: string[]; env: NodeJS.ProcessEnv }[];
  }
  const fakeUv =
    (state: FakeUv): UvRunner =>
    (_uv, args, opts) => {
      state.calls.push({ args: [...args], env: opts.env });
      const [group, verb, request] = args;
      if (group !== "python") return Promise.reject(new Error(`unexpected ${args.join(" ")}`));
      if (verb === "install") {
        if (!state.online) return Promise.reject(new Error("error: failed to fetch (offline)"));
        state.managed[request ?? ""] ??= `${request}.4`;
        return Promise.resolve("");
      }
      const managed = args.includes("--managed-python");
      const req = request?.startsWith("--") ? undefined : request;
      const version = managed
        ? req
          ? state.managed[req]
          : Object.values(state.managed)[0]
        : state.system && (!req || state.system.startsWith(req))
          ? state.system
          : undefined;
      if (!version) return Promise.reject(new Error("error: No interpreter found"));
      const where = managed ? `${opts.env.UV_PYTHON_INSTALL_DIR}/cpython-${version}` : "/usr";
      return Promise.resolve(
        args.includes("--show-version") ? `${version}\n` : `${where}/bin/python3\n`,
      );
    };

  const provider = (dataDir: string, state: FakeUv) =>
    new PythonRuntimeProvider({
      dataDir,
      uvMirror: mirror,
      uvVersion: UV,
      run: fakeUv(state),
      env: () => ({ PATH: "/usr/bin" }),
    });

  beforeAll(async () => {
    const archive = buildArchive();
    const sha = crypto.createHash("sha256").update(archive).digest("hex");
    served = {
      [`/${UV}/${asset}.sha256`]: `${sha}  ${asset}\n`,
      [`/${UV}/${asset}`]: archive,
    };
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    mirror = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("gets uv once, installs Python inside the data dir, and resolves commands to the app's .venv", async () => {
    const dataDir = path.join(tmp, "data-ok");
    const app = path.join(tmp, "app");
    const state: FakeUv = { online: true, managed: {}, calls: [] };
    const p = provider(dataDir, state);
    const lines: string[] = [];
    const opts = { ...silent, log: (l: string) => lines.push(l), workdir: app };
    const [env] = await Promise.all([p.ensure(python312, opts), p.ensure(python312, opts)]);

    expect(requests.filter((r) => r.endsWith(asset))).toHaveLength(1);
    expect(lines).toContain(`Installed uv ${UV}`);
    const uv = uvExecutable(path.join(dataDir, "tools", "uv", UV));
    expect(fs.readFileSync(uv, "utf8")).toBe("fake uv");
    expect(env).toMatchObject({ name: "python", version: "3.12.4", source: "managed" });

    // Never the user's ~/.local/bin, registry or cache.
    const install = state.calls.find((c) => c.args[1] === "install");
    expect(install?.args).toContain("--no-bin");
    expect(install?.env).toMatchObject({
      PATH: "/usr/bin",
      UV_PYTHON_INSTALL_DIR: path.join(dataDir, "runtimes", "python"),
      UV_PYTHON_BIN_DIR: path.join(dataDir, "runtimes", "python", "bin"),
      UV_CACHE_DIR: path.join(dataDir, "cache", "uv"),
      UV_NO_CONFIG: "1",
    });
    const interpreter = `${path.join(dataDir, "runtimes", "python")}/cpython-3.12.4/bin/python3`;
    expect(env.env).not.toHaveProperty("UV_PYTHON"); // it would send `uv pip` past the .venv
    expect(env.env).toMatchObject({
      UV_PYTHON_DOWNLOADS: "never",
      PYTHONUNBUFFERED: "1",
      VIRTUAL_ENV: path.join(app, ".venv"),
    });
    expect(env.pathDirs).toEqual([venvBin(app), path.dirname(uv)]);

    // Before the install step made a .venv: the managed interpreter and plain names.
    expect(await env.resolve({ command: "python", args: ["-V"] }, silent)).toEqual({
      command: interpreter,
      args: ["-V"],
    });
    // Commands that make the .venv get the managed interpreter; `uv pip` finds the .venv.
    expect(await env.resolve({ command: "uv", args: ["sync", "--frozen"] }, silent)).toEqual({
      command: uv,
      args: ["sync", "--python", interpreter, "--frozen"],
    });
    expect(await env.resolve({ command: "uv", args: ["venv", "-p", "3.11"] }, silent)).toEqual({
      command: uv,
      args: ["venv", "-p", "3.11"],
    });
    expect(await env.resolve({ command: "uv", args: ["pip", "list"] }, silent)).toEqual({
      command: uv,
      args: ["pip", "list"],
    });
    expect(await env.resolve({ command: "pip", args: ["install", "x"] }, silent)).toEqual({
      command: uv,
      args: ["pip", "install", "x"],
    });
    // After: commands the app installed come from its .venv.
    const exe = (n: string) => (process.platform === "win32" ? `${n}.exe` : n);
    fs.mkdirSync(venvBin(app), { recursive: true });
    for (const name of ["python", "uvicorn"])
      fs.writeFileSync(path.join(venvBin(app), exe(name)), "");
    expect(await env.resolve({ command: "uvicorn", args: ["main:app"] }, silent)).toEqual({
      command: path.join(venvBin(app), exe("uvicorn")),
      args: ["main:app"],
    });
    expect((await env.resolve({ command: "python3", args: [] }, silent)).command).toBe(
      path.join(venvBin(app), exe("python")),
    );
    expect(await env.resolve({ command: "gunicorn", args: [] }, silent)).toEqual({
      command: "gunicorn",
      args: [],
    });
  });

  it("doesn't run the installer for a Python that's already there", async () => {
    const state: FakeUv = { online: true, managed: { "3.12": "3.12.2" }, calls: [] };
    const lines: string[] = [];
    const env = await provider(path.join(tmp, "data-ok"), state).ensure(python312, {
      ...silent,
      log: (l: string) => lines.push(l),
    });
    expect(env.version).toBe("3.12.2");
    expect(state.calls.map((c) => c.args[1])).not.toContain("install");
    expect(lines).toEqual([]);
  });

  it("refuses a uv download whose checksum doesn't match, and tries again next time", async () => {
    const dataDir = path.join(tmp, "data-bad");
    const key = `/${UV}/${asset}.sha256`;
    const original = served[key];
    served[key] = `${"0".repeat(64)}  ${asset}\n`;
    const p = provider(dataDir, { online: true, managed: {}, calls: [] });
    try {
      await expect(p.ensure(python312, silent)).rejects.toThrow(
        /Couldn't get uv.*checksum mismatch/,
      );
      expect(fs.readdirSync(path.join(dataDir, "tools", "uv"))).toEqual([]);
    } finally {
      served[key] = original ?? "";
    }
    await expect(p.ensure(python312, silent)).resolves.toMatchObject({ version: "3.12.4" });
  });

  it("works offline with what's installed, then with the computer's own Python", async () => {
    const dataDir = path.join(tmp, "data-offline");
    const lines: string[] = [];
    const opts = { ...silent, log: (l: string) => lines.push(l) };

    const installed: FakeUv = { online: false, managed: { "3.12": "3.12.1" }, calls: [] };
    await expect(provider(dataDir, installed).ensure(python312, opts)).resolves.toMatchObject({
      version: "3.12.1",
      source: "managed",
    });

    // The app doesn't ask for a version: any installed one will do.
    const other: FakeUv = { online: false, managed: { "3.11": "3.11.9" }, calls: [] };
    await expect(
      provider(dataDir, other).ensure({ ...python312, version: "3.13", flexible: true }, opts),
    ).resolves.toMatchObject({ version: "3.11.9", source: "managed" });
    expect(lines).toContain("Using already installed Python 3.11.9 (couldn't get 3.13)");

    const system: FakeUv = { online: false, managed: {}, system: "3.12.3", calls: [] };
    await expect(provider(dataDir, system).ensure(python312, opts)).resolves.toMatchObject({
      version: "3.12.3",
      source: "system",
    });
    expect(lines).toContain(
      "Couldn't get Python 3.12, so using the Python already on this computer",
    );

    const nothing: FakeUv = { online: false, managed: {}, system: "3.9.2", calls: [] };
    await expect(provider(dataDir, nothing).ensure(python312, opts)).rejects.toThrow(
      "Python 3.12 isn't available: error: failed to fetch (offline)",
    );
  });
});

describe("Runtimes", () => {
  const named = (name: string): RuntimeProvider => ({
    ensure: (runtime) =>
      Promise.resolve({
        name,
        version: runtime?.version ?? "",
        source: "managed",
        pathDirs: [],
        resolve: (step) => Promise.resolve({ command: step.command, args: [...step.args] }),
      }),
  });
  const runtimes = new Runtimes({ node: named("node"), python: named("python") });

  it("hands each plan to its runtime, and plain commands to PATH", async () => {
    expect((await runtimes.ensure(python312, silent)).name).toBe("python");
    expect(
      (await runtimes.ensure({ name: "node", version: "24", source: "managed" }, silent)).name,
    ).toBe("node");
    expect(await runtimes.ensure(undefined, silent)).toMatchObject({
      name: "system",
      pathDirs: [],
    });
    await expect(
      runtimes.ensure({ name: "ruby", version: "3", source: "managed" }, silent),
    ).rejects.toThrow("The ruby runtime isn't supported yet");
  });
});
