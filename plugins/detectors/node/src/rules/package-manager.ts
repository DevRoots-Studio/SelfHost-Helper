import type { Step } from "@selfhost/domain";

export type PackageManagerName = "npm" | "pnpm" | "yarn" | "bun";

export interface PackageManager {
  name: PackageManagerName;
  /** From the `packageManager` field (Corepack), when pinned. */
  version?: string;
  /** The lockfile that decided it, if any. */
  lockfile?: string;
}

const LOCKFILES: readonly [string, PackageManagerName][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
];

/** `packageManager` (Corepack) wins, then the lockfile, then npm. */
export function detectPackageManager(
  files: ReadonlySet<string>,
  packageManagerField: unknown,
): PackageManager {
  const lockfile = LOCKFILES.find(([file]) => files.has(file));
  if (typeof packageManagerField === "string") {
    const match = /^(npm|pnpm|yarn|bun)@(\d[^+\s]*)/.exec(packageManagerField);
    if (match) {
      const name = match[1] as PackageManagerName;
      const own = LOCKFILES.find(([file, pm]) => pm === name && files.has(file));
      return { name, version: match[2], ...(own && { lockfile: own[0] }) };
    }
  }
  if (lockfile) return { name: lockfile[1], lockfile: lockfile[0] };
  return { name: "npm" };
}

/** Yarn 2+ ("berry") uses different install flags than Yarn 1. */
const isYarnBerry = (pm: PackageManager, files: ReadonlySet<string>) =>
  files.has(".yarnrc.yml") || Number(pm.version?.split(".")[0] ?? 1) >= 2;

/** Reproducible install when there is a lockfile; a plain install otherwise. */
export function installStep(pm: PackageManager, files: ReadonlySet<string>): Step {
  const locked = pm.lockfile !== undefined;
  switch (pm.name) {
    case "npm":
      return { command: "npm", args: locked ? ["ci"] : ["install"] };
    case "pnpm":
      return { command: "pnpm", args: locked ? ["install", "--frozen-lockfile"] : ["install"] };
    case "bun":
      return { command: "bun", args: locked ? ["install", "--frozen-lockfile"] : ["install"] };
    case "yarn":
      if (!locked) return { command: "yarn", args: ["install"] };
      return {
        command: "yarn",
        args: ["install", isYarnBerry(pm, files) ? "--immutable" : "--frozen-lockfile"],
      };
  }
}

/** Run a package.json script. */
export function runScript(pm: PackageManager, script: string): Step {
  return { command: pm.name, args: ["run", script] };
}
