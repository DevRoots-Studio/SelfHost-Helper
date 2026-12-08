// Checks the engine inside the packaged app against its file list (ADR-0032), the way the
// installed app will before starting it. The packager can leave out or change files the stage
// listed; this catches that in CI instead of on someone's computer.
//
// Run after electron-builder, from apps/client. With SELFHOST_RELEASE_KEY set, the signature is
// checked too. Engine folders given as arguments are checked instead (an installed app's, or the
// copy it made).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const client = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const release = path.join(client, "release");
const { verifyEngine } = await import("../dist/engine/integrity.js");

/** `<unpacked>/resources/selfhost`, or `<name>.app/Contents/Resources/selfhost` on macOS. */
function engines() {
  const found = [];
  for (const dir of fs.readdirSync(release, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const at = path.join(release, dir.name);
    const plain = path.join(at, "resources", "selfhost");
    if (fs.existsSync(plain)) found.push(plain);
    for (const app of fs.readdirSync(at).filter((n) => n.endsWith(".app"))) {
      const mac = path.join(at, app, "Contents", "Resources", "selfhost");
      if (fs.existsSync(mac)) found.push(mac);
    }
  }
  return found;
}

const key = process.env.SELFHOST_RELEASE_KEY?.trim();
const publicKey = key
  ? crypto.createPublicKey(key).export({ type: "spki", format: "pem" }).toString()
  : undefined;
const roots =
  process.argv.length > 2 ? process.argv.slice(2).map((p) => path.resolve(p)) : engines();
if (roots.length === 0) throw new Error(`No packaged engine found in ${release}`);
let failed = false;
for (const root of roots) {
  const result = await verifyEngine(root, publicKey);
  const where = path.relative(client, root);
  if (result.ok) console.log(`${where}: intact${result.signed ? ", signed" : ""}`);
  else {
    failed = true;
    console.error(`${where}: ${result.problem}`);
  }
}
if (failed) process.exit(1);
