import fs from "node:fs";
import path from "node:path";
import { runStep } from "@selfhost/driver-native";
import { INSTALL_MARKER } from "./node-install.js";

export type ManagedPackageManager = "pnpm" | "yarn";

interface Package {
  /** npm package spec to install. */
  spec: string;
  /** Script to run with node, relative to the install prefix. */
  bin: string;
}

/** Which npm package provides a package manager version (Corepack isn't bundled from Node 25). */
export function packageFor(name: ManagedPackageManager, version: string | undefined): Package {
  if (name === "pnpm") {
    return { spec: `pnpm@${version ?? "latest"}`, bin: "node_modules/pnpm/bin/pnpm.cjs" };
  }
  const major = Number(version?.split(".")[0] ?? 1);
  return major >= 2
    ? {
        spec: `@yarnpkg/cli-dist@${version}`,
        bin: "node_modules/@yarnpkg/cli-dist/bin/yarn.js",
      }
    : { spec: `yarn@${version ?? "1"}`, bin: "node_modules/yarn/bin/yarn.js" };
}

/**
 * Install a package manager into `<toolsDir>/<name>/<version>` with the runtime's own npm, never
 * globally. Returns the script to run with node.
 */
export async function ensurePackageManager(opts: {
  name: ManagedPackageManager;
  version: string | undefined;
  toolsDir: string;
  node: string;
  npmCli: string;
  env: Record<string, string>;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const pkg = packageFor(opts.name, opts.version);
  const prefix = path.join(opts.toolsDir, opts.name, opts.version ?? "latest");
  const script = path.join(prefix, ...pkg.bin.split("/"));
  if (fs.existsSync(path.join(prefix, INSTALL_MARKER)) && fs.existsSync(script)) return script;

  opts.log(`Installing ${pkg.spec}…`);
  fs.mkdirSync(prefix, { recursive: true });
  await runStep(
    {
      command: opts.node,
      args: [
        opts.npmCli,
        "install",
        "--prefix",
        prefix,
        "--no-save",
        "--no-audit",
        "--no-fund",
        "--ignore-scripts",
        pkg.spec,
      ],
    },
    { cwd: prefix, env: opts.env, signal: opts.signal, log: (line) => opts.log(line) },
  );
  if (!fs.existsSync(script)) throw new Error(`${pkg.spec} installed without ${pkg.bin}`);
  fs.writeFileSync(path.join(prefix, INSTALL_MARKER), new Date().toISOString());
  return script;
}
