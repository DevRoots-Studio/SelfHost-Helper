import path from "node:path";
import type { CapabilityInfo } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import type { ToolResult, ToolRunner } from "../../core/tools/tool-runner.js";
import { featureStatus, type FeatureSpec } from "./capabilities/features.js";
import { parseVersion, toolSpecs } from "./capabilities/tools.js";
import { ToolchainService } from "./toolchain.service.js";

const ok = (stdout: string, exitCode = 0, stderr = ""): ToolResult => ({
  exitCode,
  stdout,
  stderr,
  truncated: false,
});

/** A fake host: which executables exist and what each command prints. */
function host(installed: Record<string, string>, outputs: Record<string, ToolResult>) {
  const calls: string[] = [];
  const run: ToolRunner = async (file, args) => {
    // Split on both separators: the Windows cases also run on Linux and macOS CI.
    const key = `${file.split(/[\\/]/).pop()} ${args.join(" ")}`;
    calls.push(key);
    const out = outputs[key];
    if (!out) throw new Error(`unexpected ${key}`);
    return out;
  };
  return { calls, run, find: (name: string) => installed[name] };
}

const byId = (caps: CapabilityInfo[]) => new Map(caps.map((c) => [c.id, c]));

describe("ToolchainService", () => {
  it("maps installed, signed-in and running tools, and what's missing", async () => {
    const fake = host(
      {
        git: "/usr/bin/git",
        gh: "/usr/bin/gh",
        docker: "/usr/bin/docker",
        python3: "/usr/bin/python3",
      },
      {
        "git --version": ok("git version 2.47.1\n"),
        "gh --version": ok("gh version 2.62.0 (2024-11-14)\n"),
        "gh auth status --hostname github.com": ok(
          "github.com\n  ✓ Logged in to github.com account ada (keyring)\n",
        ),
        "docker --version": ok("Docker version 27.3.1, build ce12230\n"),
        "docker version --format {{.Server.Version}}": ok(
          "",
          1,
          "Cannot connect to the Docker daemon. Is the docker daemon running?",
        ),
        "python3 --version": ok("Python 3.12.7\n"),
      },
    );
    const service = new ToolchainService({
      dataDir: "/data",
      platform: "linux",
      run: fake.run,
      find: fake.find,
      isFile: () => false,
      now: () => 42,
    });
    const { capabilities, features, checkedAt } = await service.get();
    const caps = byId(capabilities);
    expect(checkedAt).toBe(42);
    expect(caps.get("git")).toMatchObject({
      state: "available",
      version: "2.47.1",
      source: "system",
      path: "/usr/bin/git",
    });
    expect(caps.get("gh.authenticated")).toMatchObject({
      state: "available",
      detail: "Signed in as ada",
    });
    expect(caps.get("docker.engine")).toMatchObject({
      state: "missing",
      fixes: [{ kind: "start-service", service: "docker" }],
    });
    expect(caps.get("runtime.python")).toMatchObject({ state: "available", version: "3.12.7" });
    expect(caps.get("kubectl")).toMatchObject({
      state: "missing",
      fixes: [{ kind: "open-docs", url: "https://kubernetes.io/docs/tasks/tools/" }],
    });
    // Deep checks only run for tools that were found.
    expect(caps.has("k8s.context")).toBe(false);

    const feature = (id: string) => features.find((f) => f.id === id);
    expect(feature("github")).toMatchObject({ state: "ready", missing: [] });
    expect(feature("docker")).toMatchObject({ state: "unavailable", missing: ["docker.engine"] });
    expect(feature("tunnels.cloudflare")).toMatchObject({ state: "ready" }); // downloaded on use
    expect(feature("search")).toMatchObject({ state: "degraded", missing: ["ripgrep"] });
  });

  it("prefers the managed copy and spots the Windows Store python shortcut", async () => {
    const stub = "C:\\Users\\ada\\AppData\\Local\\Microsoft\\WindowsApps\\python.exe";
    const fake = host(
      { python: stub },
      {
        "cloudflared.exe --version": ok("cloudflared version 2024.11.0 (built 2024-11-05)\n"),
        "python.exe --version": ok(
          "",
          9009,
          "Python was not found; run without arguments to install",
        ),
      },
    );
    const managed = path.join("C:\\data", "tools", "cloudflared", "cloudflared.exe");
    const service = new ToolchainService({
      dataDir: "C:\\data",
      platform: "win32",
      run: fake.run,
      find: fake.find,
      isFile: (f) => f === managed,
    });
    const caps = byId((await service.get()).capabilities);
    expect(caps.get("cloudflared")).toMatchObject({
      state: "available",
      source: "managed",
      version: "2024.11.0",
    });
    expect(caps.get("runtime.python")).toMatchObject({
      state: "missing",
      detail: "Only the Microsoft Store shortcut is installed",
    });
  });

  it("reports a tool that doesn't run, and shares concurrent checks", async () => {
    const fake = host(
      { git: "/usr/bin/git" },
      { "git --version": ok("", 127, "error while loading shared libraries: libpcre2") },
    );
    const service = new ToolchainService({
      dataDir: "/data",
      platform: "linux",
      run: fake.run,
      find: fake.find,
      isFile: () => false,
      tools: toolSpecs("linux").filter((t) => t.id === "git"),
    });
    await Promise.all([service.refresh(), service.refresh(), service.get()]);
    expect(fake.calls).toEqual(["git --version"]);
    expect(byId(service.snapshot().capabilities).get("git")).toMatchObject({
      state: "error",
      detail: "error while loading shared libraries: libpcre2",
    });
  });
});

describe("featureStatus", () => {
  const cap = (id: string, state: CapabilityInfo["state"]): CapabilityInfo => ({
    id,
    label: id,
    state,
    fixes: state === "available" ? [] : [{ kind: "open-docs", url: `https://docs/${id}` }],
    checkedAt: 0,
  });
  const feature: FeatureSpec = { id: "f", label: "F", requires: ["a", "b"], optional: ["c"] };

  it("is unavailable without a requirement, degraded without an extra", () => {
    const caps = (...list: CapabilityInfo[]) => new Map(list.map((c) => [c.id, c]));
    expect(featureStatus(feature, caps(cap("a", "available"), cap("b", "missing")))).toMatchObject({
      state: "unavailable",
      missing: ["b", "c"],
      fixes: [{ kind: "open-docs", url: "https://docs/b" }],
    });
    expect(
      featureStatus(feature, caps(cap("a", "available"), cap("b", "available"), cap("c", "error"))),
    ).toMatchObject({ state: "degraded", missing: ["c"] });
    expect(
      featureStatus(
        feature,
        caps(cap("a", "available"), cap("b", "degraded"), cap("c", "available")),
      ),
    ).toMatchObject({ state: "degraded", missing: [] });
  });

  it("parses versions out of tool output", () => {
    expect(parseVersion("git version 2.47.1.windows.1")).toBe("2.47.1");
    expect(parseVersion("v22.11.0")).toBe("22.11.0");
    expect(parseVersion("Client Version: v1.31.2\nKustomize Version: v5.4.2")).toBe("1.31.2");
    expect(parseVersion("nothing")).toBeUndefined();
  });
});
