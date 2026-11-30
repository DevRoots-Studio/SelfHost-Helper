import fs from "node:fs";
import path from "node:path";
import { INSTALL_MARKER, downloadVerified, unpack } from "./download.js";

/** static-php-cli's builds for Linux and macOS (a single static `php`). */
export const STATIC_PHP_DIST = "https://dl.static-php.dev/static-php-cli/common";
/** The PHP project's Windows builds; `releases.json` lists each minor's latest with its SHA-256. */
export const WINDOWS_PHP_DIST = "https://windows.php.net/downloads/releases";
export const COMPOSER_DIST = "https://getcomposer.org/download";

/** Composer, pinned like uv (ADR-0044); its SHA-256 as getcomposer.org and GitHub publish it. */
export const COMPOSER = {
  version: "2.11.2",
  sha256: "dd158c0afd41d15fac89e1b4e47b5d42911fe316c3687cd5edac98319b25d028",
};

export interface PhpBuild {
  version: string;
  /** File name under the dist (Linux/macOS) or `releases.json`'s path (Windows). */
  file: string;
  sha256: string;
}

const STATIC_KEYS: Record<string, string> = {
  "linux-x64": "linux-x86_64",
  "linux-arm64": "linux-aarch64",
  "darwin-x64": "macos-x86_64",
  "darwin-arm64": "macos-aarch64",
};

const staticBuild = (version: string, key: string, sha256: string): PhpBuild => ({
  version,
  file: `php-${version}-cli-${key}.tar.gz`,
  sha256,
});

/**
 * Pinned static PHP builds per minor, newest first (ADR-0044). static-php.dev publishes no
 * checksums, so these were computed from the files; they're built with the extensions most apps
 * need (pdo_mysql/pgsql/sqlite, mbstring, openssl, curl, gd, zip; no intl).
 */
export const STATIC_PHP_BUILDS: Record<string, Record<string, PhpBuild>> = {
  "8.5": {
    "linux-x86_64": staticBuild(
      "8.5.8",
      "linux-x86_64",
      "517a18e0f0874de35669fe134eb3c52508e128a6d1da5bf890760cb800ada410",
    ),
    "linux-aarch64": staticBuild(
      "8.5.8",
      "linux-aarch64",
      "af995ef6b3187b39932a00714dfb97e44bfa40a9243c4c29f61f19d583950753",
    ),
    "macos-x86_64": staticBuild(
      "8.5.8",
      "macos-x86_64",
      "05751000c6643f82e8377ed19d55bc159f84bbed46ace1fcc6f62be9866c787c",
    ),
    "macos-aarch64": staticBuild(
      "8.5.8",
      "macos-aarch64",
      "cba9bd8b38b51ef2c7cebf02af689e4481bbd07f65edc0b63d3a43b04e0c9db7",
    ),
  },
  "8.4": {
    "linux-x86_64": staticBuild(
      "8.4.23",
      "linux-x86_64",
      "1aeed5bc7967977ca5b1da7163acd91bf9ba3ac56037045d4e91ee2ff2712bb7",
    ),
    "linux-aarch64": staticBuild(
      "8.4.23",
      "linux-aarch64",
      "0978d89157292bcc9268a34a73a4d5d2793f8dff1403b5138a94d2af6b7a09b0",
    ),
    "macos-x86_64": staticBuild(
      "8.4.23",
      "macos-x86_64",
      "bd1c20f355e73a9f807b24ba62fd98f3a57bc08d063ebb3aa6393909e01ce89e",
    ),
    "macos-aarch64": staticBuild(
      "8.4.23",
      "macos-aarch64",
      "bba286e442796dbd420d778a016e2817b31d5036d11b3ba316d19a60de912cdc",
    ),
  },
  "8.3": {
    "linux-x86_64": staticBuild(
      "8.3.32",
      "linux-x86_64",
      "d7ff2bc40846f4efed2757e5929f7469c96f672fbf33eb4bb80cd695534750fe",
    ),
    "linux-aarch64": staticBuild(
      "8.3.32",
      "linux-aarch64",
      "e7644c646a62c44627d00e3deff498eeb943814adcc948b3de42a8ebfe07aaf2",
    ),
    "macos-x86_64": staticBuild(
      "8.3.32",
      "macos-x86_64",
      "aad1365eb29a6788c59494d39bc71ef5f72a8a384495b0d6004007a768449f8b",
    ),
    "macos-aarch64": staticBuild(
      "8.3.32",
      "macos-aarch64",
      "1cc8148750bd1722031daba1618825a8b7d0a3830bb92c50d8dd844a1dcfb306",
    ),
  },
};

/** `8.3.4` / `8.3` → `8.3`. */
export const phpMinor = (version: string) => /^(\d+\.\d+)/.exec(version.trim())?.[1];

export function staticPhpKey(platform: string, arch: string): string | undefined {
  return STATIC_KEYS[`${platform}-${arch}`];
}

interface WindowsRelease {
  version?: string;
  [build: string]: unknown;
}

/** The newest non-thread-safe x64 build of `minor` in windows.php.net's `releases.json`. */
export function pickWindowsPhp(releases: unknown, minor: string): PhpBuild | undefined {
  const entry = (releases as Record<string, WindowsRelease> | null)?.[minor];
  if (!entry?.version) return undefined;
  for (const [key, value] of Object.entries(entry)) {
    if (!/^nts-v[sc]\d+-x64$/.test(key)) continue;
    const zip = (value as { zip?: { path?: unknown; sha256?: unknown } }).zip;
    if (typeof zip?.path === "string" && typeof zip.sha256 === "string") {
      return { version: entry.version, file: zip.path, sha256: zip.sha256 };
    }
  }
  return undefined;
}

export const phpExecutable = (home: string, platform: string = process.platform) =>
  path.join(home, platform === "win32" ? "php.exe" : "php");

/**
 * Extensions the Windows build ships as DLLs but doesn't turn on; Composer needs openssl, curl
 * and zip, and most apps mbstring and PDO.
 */
const WINDOWS_EXTENSIONS = [
  "curl",
  "fileinfo",
  "gd",
  "intl",
  "mbstring",
  "openssl",
  "pdo_mysql",
  "pdo_pgsql",
  "pdo_sqlite",
  "sqlite3",
  "zip",
];

/** php.ini for the Windows build, next to php.exe, where PHP looks first. */
export const windowsPhpIni = () =>
  [
    "; Written by SelfHost Helper (ADR-0044).",
    'extension_dir = "ext"',
    ...WINDOWS_EXTENSIONS.map((e) => `extension=${e}`),
    "",
  ].join("\r\n");

/**
 * Download a PHP build, verify its SHA-256, and keep it at `<dir>/<version>` (10-toolchain
 * "managed downloads"). Idempotent.
 */
export async function installPhp(opts: {
  /** `<dataDir>/runtimes/php` */
  dir: string;
  build: PhpBuild;
  url: string;
  platform?: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const { build } = opts;
  const platform = opts.platform ?? process.platform;
  const target = path.join(opts.dir, build.version);
  if (fs.existsSync(path.join(target, INSTALL_MARKER))) return target;
  fs.mkdirSync(opts.dir, { recursive: true });
  const work = fs.mkdtempSync(path.join(opts.dir, ".download-"));
  try {
    const archive = path.join(work, path.posix.basename(build.file));
    await downloadVerified({
      url: opts.url,
      digest: build.sha256,
      file: archive,
      what: `PHP ${build.version}`,
      fetch: opts.fetch,
      signal: opts.signal,
      log: opts.log,
    });
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked);
    await unpack(archive, unpacked, `PHP ${build.version}`, opts.signal);
    const php = phpExecutable(unpacked, platform);
    if (!fs.existsSync(php)) throw new Error("Unexpected PHP archive layout (no php binary)");
    if (platform === "win32") fs.writeFileSync(path.join(unpacked, "php.ini"), windowsPhpIni());
    else fs.chmodSync(php, 0o755);
    fs.rmSync(target, { recursive: true, force: true });
    fs.renameSync(unpacked, target);
    fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
    opts.log(`Installed PHP ${build.version}`);
    return target;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * `composer` (and `composer.bat`) beside the phar, for the console, where commands go through a
 * shell: they run the phar with the `php` first on PATH, which is the managed one.
 */
export function writeComposerShims(dir: string): void {
  const sh = path.join(dir, "composer");
  fs.writeFileSync(sh, '#!/bin/sh\nexec php "$(dirname "$0")/composer.phar" "$@"\n');
  fs.chmodSync(sh, 0o755);
  fs.writeFileSync(path.join(dir, "composer.bat"), '@php "%~dp0composer.phar" %*\r\n');
}

/** Composer's phar at `<dir>/<version>/composer.phar`, verified, with its shims. Idempotent. */
export async function installComposer(opts: {
  /** `<dataDir>/tools/composer` */
  dir: string;
  version: string;
  sha256: string;
  dist: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  log(line: string): void;
}): Promise<string> {
  const target = path.join(opts.dir, opts.version);
  const phar = path.join(target, "composer.phar");
  if (fs.existsSync(path.join(target, INSTALL_MARKER))) return phar;
  fs.mkdirSync(target, { recursive: true });
  await downloadVerified({
    url: `${opts.dist.replace(/\/+$/, "")}/${opts.version}/composer.phar`,
    digest: opts.sha256,
    file: phar,
    what: `Composer ${opts.version}`,
    fetch: opts.fetch,
    signal: opts.signal,
    log: opts.log,
  });
  writeComposerShims(target);
  fs.writeFileSync(path.join(target, INSTALL_MARKER), new Date().toISOString());
  return phar;
}
