// Lays out what an installer ships, in apps/client/stage (electron-builder.yml packs it):
//
//   stage/app  the Electron main process, bundled into one file (no node_modules to collect)
//              plus the preload and a minimal package.json
//   stage/ui   the built interface
//
// The engine isn't in it: it's installed apart, per user (ADR-0059). SELFHOST_RELEASE_KEY (the
// release key, PKCS#8 PEM) builds its public half into the main process, which installs the
// engine only from a release list it signed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import crypto from "node:crypto";

const client = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(client, "../..");
const stage = path.join(client, "stage");
// The release key signs the engine's release list; its public half goes into the app.
const releaseKey = process.env.SELFHOST_RELEASE_KEY?.trim() || undefined;
const releasePublicKey = releaseKey
  ? crypto.createPublicKey(releaseKey).export({ type: "spki", format: "pem" }).toString()
  : "";
if (releaseKey && crypto.createPrivateKey(releaseKey).asymmetricKeyType !== "ed25519") {
  throw new Error("SELFHOST_RELEASE_KEY must be an Ed25519 private key (PKCS#8 PEM)");
}
if (!releaseKey) console.warn("SELFHOST_RELEASE_KEY isn't set: this app can't install the engine.");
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

// 2. The interface.
fs.cpSync(path.join(root, "apps", "client-ui", "dist", "client"), path.join(stage, "ui"), {
  recursive: true,
});

console.log(`Staged in ${path.relative(root, stage)}`);
