import { describe, expect, it } from "vitest";
import { resolveNodeVersion } from "./node-version.js";
import { detectPackageManager, installStep } from "./package-manager.js";

describe("package manager", () => {
  const files = (...names: string[]) => new Set(names);

  it("prefers the packageManager field, then the lockfile, then npm", () => {
    expect(detectPackageManager(files("yarn.lock"), "pnpm@9.12.0+sha512.abc")).toEqual({
      name: "pnpm",
      version: "9.12.0",
    });
    expect(detectPackageManager(files("pnpm-lock.yaml"), "pnpm@9.12.0")).toEqual({
      name: "pnpm",
      version: "9.12.0",
      lockfile: "pnpm-lock.yaml",
    });
    expect(detectPackageManager(files("bun.lock"), undefined)).toEqual({
      name: "bun",
      lockfile: "bun.lock",
    });
    expect(detectPackageManager(files(), "not a pm")).toEqual({ name: "npm" });
  });

  it("installs reproducibly only when there is a lockfile", () => {
    const npm = (lockfile?: string) => ({ name: "npm" as const, ...(lockfile && { lockfile }) });
    expect(installStep(npm("package-lock.json"), files()).args).toEqual(["ci"]);
    expect(installStep(npm(), files()).args).toEqual(["install"]);
    const yarn = { name: "yarn" as const, lockfile: "yarn.lock" };
    expect(installStep(yarn, files()).args).toEqual(["install", "--frozen-lockfile"]);
    expect(installStep(yarn, files(".yarnrc.yml")).args).toEqual(["install", "--immutable"]);
    expect(installStep({ ...yarn, version: "4.5.0" }, files()).args).toEqual([
      "install",
      "--immutable",
    ]);
  });
});

describe("node version", () => {
  it("reads version files before engines", () => {
    expect(resolveNodeVersion({ nodeVersionFile: "20.11.1\n", nvmrc: "18" })).toEqual({
      version: "20.11.1",
      source: ".node-version",
    });
    expect(resolveNodeVersion({ nvmrc: "v18", engines: ">=22" })).toEqual({
      version: "18",
      source: ".nvmrc",
    });
  });

  it("treats aliases as unpinned", () => {
    expect(resolveNodeVersion({ nvmrc: "lts/*" })).toEqual({ version: "26", source: "default" });
  });

  it("picks the newest LTS that satisfies engines", () => {
    const engines = (range: string) => resolveNodeVersion({ engines: range }).version;
    expect(engines(">=18")).toBe("26");
    expect(engines("^20.11")).toBe("20");
    expect(engines(">=18 <23")).toBe("22");
    expect(engines("22.x || 20.x")).toBe("22");
    // Nothing LTS fits: fall back to the minimum the range allows.
    expect(engines("^21")).toBe("21");
    expect(resolveNodeVersion({ engines: "banana" }).source).toBe("default");
  });
});
