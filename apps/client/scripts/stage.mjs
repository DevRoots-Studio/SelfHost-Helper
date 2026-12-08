// Lays out what an installer ships, in apps/client/stage (electron-builder.yml packs it):
//
//   stage/app       the Electron main process, bundled into one file (no node_modules to collect)
//                   plus the preload and a minimal package.json
//   stage/selfhost  the engine: this machine's Node (the pinned one from .node-version, so the
//                   native addons match it) and the daemon deployed with its production modules,
//                   in a flat node_modules (pnpm's own layout nests paths past Windows' 260
//                   characters, and the Windows installer leaves those files out: v1.0.0)
//   stage/ui        the built interface
//
//   stage/selfhost/manifest.json  every engine file's SHA-256 (ADR-0032), and manifest.sig, its
//                  Ed25519 signature when SELFHOST_RELEASE_KEY (the release key, PKCS#8 PEM) is set.
//                  The key's public half is built into the main process, which checks the engine
//                  before starting it.
//
// Run after `pnpm run build`, on the OS and architecture the installer is for.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import crypto from "node:crypto";

const client = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(client, "../..");
const stage = path.join(client, "stage");
const want = fs.readFileSync(path.join(root, ".node-version"), "utf8").trim().replace(/^v/, "");
// The shipped Node is this one, and the daemon's native addons were installed for it.
const major = (v) => v.split(".")[0];
if (major(process.versions.node) !== major(want) && !process.env.SELFHOST_STAGE_ANY_NODE) {
  throw new Error(
    `Stage with Node ${want} (.node-version); this is ${process.versions.node}. ` +
      "Set SELFHOST_STAGE_ANY_NODE=1 for a local test build.",
  );
}

// The release key signs the engine's file list; its public half goes into the app.
const releaseKey = process.env.SELFHOST_RELEASE_KEY?.trim() || undefined;
const releasePublicKey = releaseKey
  ? crypto.createPublicKey(releaseKey).export({ type: "spki", format: "pem" }).toString()
  : "";
if (releaseKey && crypto.createPrivateKey(releaseKey).asymmetricKeyType !== "ed25519") {
  throw new Error("SELFHOST_RELEASE_KEY must be an Ed25519 private key (PKCS#8 PEM)");
}
if (!releaseKey)
  console.warn("SELFHOST_RELEASE_KEY isn't set: the engine's file list is unsigned.");
const version =
  process.env.SELFHOST_VERSION ||
  JSON.parse(fs.readFileSync(path.join(client, "package.json"), "utf8")).version;

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, "app", "preload"), { recursive: true });

// 1. The main process.
await build({
  entryPoints: [path.join(client, "dist", "main.js")],
  outfile: path.join(stage, "app", "main.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["electron"],
  // Built in, so changing the environment can't swap the key the engine is checked against.
  define: { "process.env.SELFHOST_RELEASE_PUBLIC_KEY": JSON.stringify(releasePublicKey) },
  // Bundled CommonJS dependencies call require(); give the ES module one.
  banner: {
    js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
  },
  legalComments: "none",
});
fs.copyFileSync(
  path.join(client, "dist", "preload", "preload.cjs"),
  path.join(stage, "app", "preload", "preload.cjs"),
);
fs.writeFileSync(
  path.join(stage, "app", "package.json"),
  JSON.stringify(
    {
      name: "selfhost-helper",
      productName: "SelfHost Helper",
      // Releases pass the tag's version (release.yml); local builds keep package.json's.
      version,
      description: "Run and share the apps on your computer.",
      author: "DevRoots Studio",
      homepage: "https://github.com/DevRoots-Studio/SelfHost-Helper",
      type: "module",
      main: "main.js",
      desktopName: "selfhost-helper.desktop",
    },
    null,
    2,
  ),
);

// 2. The engine.
const engine = path.join(stage, "selfhost");
execFileSync(
  "pnpm",
  [
    "--filter",
    "@selfhost/daemon",
    "deploy",
    "--prod",
    "--legacy",
    "--config.node-linker=hoisted",
    path.join(engine, "daemon"),
  ],
  { cwd: root, stdio: "inherit", shell: process.platform === "win32" },
);
prune(path.join(engine, "daemon"));
checkPathLengths(engine);
// The engine reports this version (system.hello); the app compares it to its own after an update
// to swap an older engine for this one (ADR-0058).
const daemonPackage = path.join(engine, "daemon", "package.json");
fs.writeFileSync(
  daemonPackage,
  `${JSON.stringify({ ...JSON.parse(fs.readFileSync(daemonPackage, "utf8")), version }, null, 2)}\n`,
);
fs.copyFileSync(
  process.execPath,
  path.join(engine, process.platform === "win32" ? "node.exe" : "node"),
);

// The engine's file list, signed when there's a release key (ADR-0032).
const { buildManifest, signManifest, MANIFEST_FILE, SIGNATURE_FILE } =
  await import("../dist/engine/integrity.js");
const manifest = Buffer.from(`${JSON.stringify(await buildManifest(engine, version), null, 1)}\n`);
fs.writeFileSync(path.join(engine, MANIFEST_FILE), manifest);
if (releaseKey)
  fs.writeFileSync(path.join(engine, SIGNATURE_FILE), signManifest(manifest, releaseKey));

// 3. The interface.
fs.cpSync(path.join(root, "apps", "client-ui", "dist", "client"), path.join(stage, "ui"), {
  recursive: true,
});

console.log(`Staged in ${path.relative(root, stage)}`);

/**
 * What the engine never loads: sources, type declarations, docs and source maps, the native
 * addons' C sources, and packages only pulled in as optional peers or for types.
 */
function prune(dir) {
  // pnpm's lock of the deploy, and its command shims (links; the engine runs nothing from them).
  fs.rmSync(path.join(dir, "node_modules", ".pnpm"), { recursive: true, force: true });
  fs.rmSync(path.join(dir, "node_modules", ".bin"), { recursive: true, force: true });
  fs.rmSync(path.join(dir, "src"), { recursive: true, force: true });
  fs.rmSync(path.join(dir, ".turbo"), { recursive: true, force: true }); // build logs
  const junk = /(\.d\.[cm]?ts|\.map|\.md|\.markdown|\.test\.[cm]?js|tsconfig.*\.json)$/i;
  // electron-builder never copies these (builder-util's copyDir skips them by name), so they
  // can't be in the engine's file list either: the installed engine would fail its check.
  const neverPacked = new Set([".gitkeep", ".DS_Store"]);
  const walk = (at) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, entry.name);
      // pnpm links packages into each other; drop the links that pointed at what was pruned
      // (Windows installers can't pack a junction to nowhere).
      if (entry.isSymbolicLink()) {
        if (!fs.existsSync(full)) fs.rmSync(full, { force: true });
        continue;
      }
      if (entry.isDirectory()) {
        // Types, and PGlite (an optional peer of Drizzle the engine never loads), wherever the
        // flat layout put them.
        const unused =
          (entry.name === "@types" && path.basename(at) === "node_modules") ||
          (entry.name === "pglite" && path.basename(at) === "@electric-sql");
        if (unused) {
          fs.rmSync(full, { recursive: true, force: true });
          continue;
        }
        // better-sqlite3 and friends ship their C/C++ sources next to the built addon.
        const addonSources =
          ["deps", "src"].includes(entry.name) && fs.existsSync(path.join(at, "binding.gyp"));
        if (addonSources) fs.rmSync(full, { recursive: true, force: true });
        else walk(full);
      } else if (junk.test(entry.name) || neverPacked.has(entry.name)) {
        fs.rmSync(full, { force: true });
      }
    }
  };
  walk(dir);
}

/**
 * Every engine path must fit Windows' 260 characters once installed. The longest folder it goes
 * in is the engine copy, `C:\Users\<name>\AppData\Local\SelfHost Helper\engine\<version>\`, or
 * the app's own `...\AppData\Local\Programs\SelfHost Helper\resources\selfhost\`: about 75
 * characters plus the user's name. 160 leaves room for a name of 25.
 */
function checkPathLengths(dir) {
  const limit = 160;
  const long = [];
  const walk = (at, rel) => {
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (child.length > limit) long.push(child);
      if (entry.isDirectory()) walk(path.join(at, entry.name), child);
    }
  };
  walk(dir, "");
  if (long.length > 0) {
    throw new Error(
      `${long.length} engine paths are longer than ${limit} characters, too long for Windows ` +
        `once installed. The longest:\n${long
          .sort((a, b) => b.length - a.length)
          .slice(0, 5)
          .join("\n")}`,
    );
  }
}
