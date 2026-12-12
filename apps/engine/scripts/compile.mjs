// Compiles the single-file engine (ADR-0059): `bin/selfhost` (`selfhost.exe` on Windows), for
// this OS and architecture. Bun bundles src/main.ts with the built workspace packages and embeds
// the native addons it finds (SQLite, the keychain) and the database migrations.
//
// Run after `pnpm run build`, on the OS the engine is for: the native addons in node_modules are
// this machine's. SELFHOST_VERSION sets the version (default: 0.0.0-dev); SELFHOST_RELEASE_KEY
// (the Ed25519 release key, PKCS#8 PEM) builds its public half in, for `selfhost update`.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(engine, "../..");
const version = process.env.SELFHOST_VERSION || "0.0.0-dev";
// Release builds: the release key's public half goes in, and `selfhost update` only takes
// releases signed with it. Builds without the key can't update themselves.
const releaseKey = process.env.SELFHOST_RELEASE_KEY?.trim() || undefined;
const publicKey = releaseKey
  ? crypto.createPublicKey(releaseKey).export({ type: "spki", format: "pem" }).toString()
  : "";
// The bun package's own binary: named bun.exe on every OS (pnpm's .bin has only a shim on Windows).
const bun = path.join(engine, "node_modules", "bun", "bin", "bun.exe");
const out = path.join(engine, "bin", process.platform === "win32" ? "selfhost.exe" : "selfhost");

// NestJS loads these only for features the engine doesn't use (microservices, websockets,
// validation pipes, Express, Fastify's static/view/multipart plugins).
const optional = [
  "@fastify/multipart",
  "@fastify/static",
  "@fastify/view",
  "@nestjs/microservices",
  "@nestjs/microservices/microservices-module.js",
  "@nestjs/platform-express",
  "@nestjs/websockets",
  "@nestjs/websockets/socket-module.js",
  "class-transformer",
  "class-validator",
];

// The sources and the migrations go in beside the entry, so they're embedded as `migrations/` under the
// executable's folder (src/main.ts reads them from there).
const work = path.join(engine, ".compile");
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });
fs.cpSync(path.join(engine, "src"), work, {
  recursive: true,
  filter: (file) => !file.endsWith(".test.ts"),
});
fs.cpSync(path.join(root, "packages", "db", "migrations"), path.join(work, "migrations"), {
  recursive: true,
});
// SQLite's addon, required directly so Bun embeds it (src/sqlite-addon.ts). Where better-sqlite3
// itself looks, in its order (lib/binding.js): a local compile, else the prebuilt one for this OS.
const sqlitePkg = path.dirname(
  createRequire(path.join(root, "packages", "db", "package.json")).resolve(
    "better-sqlite3/package.json",
  ),
);
const sqliteAddon = [
  path.join(sqlitePkg, "build", "Debug", "better_sqlite3.node"),
  path.join(sqlitePkg, "build", "Release", "better_sqlite3.node"),
  path.join(sqlitePkg, "prebuilds", `${process.platform}-${process.arch}.node`),
].find((file) => fs.existsSync(file));
if (!sqliteAddon) throw new Error(`No better_sqlite3.node for this OS in ${sqlitePkg}`);
fs.writeFileSync(
  path.join(work, "sqlite-addon.ts"),
  `const addon: object = require(${JSON.stringify(sqliteAddon)});\nexport default addon;\n`,
);
fs.mkdirSync(path.dirname(out), { recursive: true });

execFileSync(
  bun,
  [
    "build",
    "--compile",
    ...optional.flatMap((name) => ["--external", name]),
    "--define",
    `SELFHOST_VERSION=${JSON.stringify(version)}`,
    "--define",
    `SELFHOST_RELEASE_PUBLIC_KEY=${JSON.stringify(publicKey)}`,
    "--asset",
    "migrations",
    "main.ts",
    "--outfile",
    out,
  ],
  { cwd: work, stdio: "inherit" },
);
fs.rmSync(work, { recursive: true, force: true });
console.log(`Compiled ${path.relative(root, out)} (${version})`);
