import type { Plan, PlanEnvVar } from "@selfhost/domain";
import {
  ENV_EXAMPLE_FILES,
  parseEnvExample,
  readJson,
  type Detection,
  type Detector,
  type SourceSnapshot,
} from "@selfhost/plugin-sdk";
import {
  FRAMEWORKS,
  genericPlan,
  type FrameworkPlan,
  type PhpContext,
} from "./rules/frameworks.js";
import { SUPPORTED_PHPS, resolvePhpVersion } from "./rules/php-version.js";

/** Settings the daemon provides itself; never ask the user for them. */
const MANAGED_ENV = new Set(["PORT", "HOST"]);

/**
 * Extensions in the managed PHP builds (ADR-0044); anything else an app requires is explained.
 * Core ones (json, pcre, spl …) are always there.
 */
const MANAGED_EXTENSIONS = new Set([
  "bcmath",
  "bz2",
  "calendar",
  "ctype",
  "curl",
  "date",
  "dom",
  "exif",
  "fileinfo",
  "filter",
  "ftp",
  "gd",
  "gmp",
  "hash",
  "iconv",
  "json",
  "libxml",
  "mbstring",
  "mysqlnd",
  "openssl",
  "pcntl",
  "pcre",
  "pdo",
  "pdo_mysql",
  "pdo_pgsql",
  "pdo_sqlite",
  "pgsql",
  "phar",
  "posix",
  "random",
  "redis",
  "reflection",
  "session",
  "simplexml",
  "soap",
  "sockets",
  "spl",
  "sqlite3",
  "standard",
  "tokenizer",
  "xml",
  "xmlreader",
  "xmlwriter",
  "zip",
  "zlib",
]);

interface ComposerJson {
  name?: unknown;
  require?: Record<string, unknown>;
  "require-dev"?: Record<string, unknown>;
  config?: { platform?: { php?: unknown } };
}

/**
 * PHP apps (09-detection-pipeline, ADR-0044): packages installed with a managed Composer into
 * the app's `vendor`; the PHP version from `.php-version` or composer.json; Laravel (artisan
 * serve), Symfony, Slim and plain sites on PHP's built-in server.
 */
export const phpDetector: Detector = {
  id: "php",
  ecosystems: ["php"],

  async detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    const files = new Set(snapshot.files);
    const composer = files.has("composer.json");
    if (!composer && !files.has("index.php") && !files.has("public/index.php")) return null;

    const manifest = composer
      ? ((await readJson<ComposerJson>(snapshot, "composer.json")) ?? {})
      : ({} as ComposerJson);
    const require = { ...(manifest["require-dev"] ?? {}), ...(manifest.require ?? {}) };
    const ctx: PhpContext = { files, packages: new Set(Object.keys(require)) };
    const framework = FRAMEWORKS.find((f) => f.matches(ctx));
    const generic = genericPlan(ctx);
    const fw: FrameworkPlan = framework
      ? framework.plan(ctx)
      : (generic ?? {
          what: composer ? "a PHP project" : "a PHP site",
          warnings: [
            "Couldn't find how to start it. Add a public/index.php, or set the start command by hand.",
          ],
        });

    const php = resolvePhpVersion({
      phpVersionFile: await snapshot.readText(".php-version"),
      platformPhp: manifest.config?.platform?.php,
      requirePhp: (manifest.require ?? {}).php,
    });
    const minor = /^\d+\.\d+/.exec(php.version)?.[0] ?? php.version;

    const install = composer
      ? [
          {
            command: "composer",
            args: ["install", "--no-interaction", "--prefer-dist", "--optimize-autoloader"],
          },
        ]
      : [];

    const explanation = [
      `This is ${fw.what}.`,
      composer ? "Its packages are installed with Composer into the vendor folder." : "",
      php.source === "default"
        ? `It runs on PHP ${php.version} (the app doesn't ask for a version).`
        : `It runs on PHP ${php.version} (from ${php.source}).`,
      fw.start ? `It starts with: ${[fw.start.command, ...fw.start.args].join(" ")}` : "",
    ].filter(Boolean);

    const warnings = [...(fw.warnings ?? [])];
    if (composer && !files.has("composer.lock")) {
      warnings.push("There's no composer.lock, so installs may pick newer package versions.");
    }
    if (!(SUPPORTED_PHPS as readonly string[]).includes(minor)) {
      warnings.push(
        `PHP ${minor} can't be downloaded here (only ${SUPPORTED_PHPS.join(", ")}). It runs on a PHP ${minor} already on this computer, or in Docker.`,
      );
    }
    const missing = Object.keys(manifest.require ?? {})
      .filter((p) => p.startsWith("ext-"))
      .map((p) => p.slice(4).toLowerCase())
      .filter((e) => !MANAGED_EXTENSIONS.has(e));
    if (missing.length) {
      warnings.push(
        `It needs PHP extensions the downloaded PHP may not have (${missing.join(", ")}). If the install stops on them, run it in Docker.`,
      );
    }

    const plan: Plan = {
      detector: "php",
      confidence: 0,
      runtime: {
        name: "php",
        version: php.version,
        source: "managed",
        ...(php.source === "default" && { flexible: true }),
      },
      ...(composer && { packageManager: "composer" }),
      install,
      build: fw.build ?? [],
      ...(fw.start && { start: fw.start }),
      workdir: ".",
      ports: [{ name: "web", protocol: "http" }],
      // Laravel reads its .env (made from .env.example by the setup step), so it asks for nothing.
      env:
        framework?.id === "laravel"
          ? [...(fw.env ?? [])]
          : [...(fw.env ?? []), ...(await envFromExamples(snapshot, files, fw.env ?? []))],
      ...(fw.start && {
        healthCheck: { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 },
      }),
      notes: explanation,
    };
    plan.confidence = !fw.start ? 0.3 : !composer ? 0.5 : framework ? 0.9 : 0.75;

    const name = typeof manifest.name === "string" ? manifest.name.split("/").pop() : undefined;
    return {
      confidence: plan.confidence,
      specificity: framework ? 2 : 1,
      plan,
      explanation,
      warnings,
      ...(name?.trim() && { suggestedName: name.trim() }),
    };
  },
};

async function envFromExamples(
  snapshot: SourceSnapshot,
  files: ReadonlySet<string>,
  already: readonly PlanEnvVar[],
): Promise<PlanEnvVar[]> {
  const file = ENV_EXAMPLE_FILES.find((f) => files.has(f));
  const text = file ? await snapshot.readText(file) : undefined;
  const taken = new Set([...MANAGED_ENV, ...already.map((v) => v.key)]);
  return text ? parseEnvExample(text).filter((v) => !taken.has(v.key)) : [];
}
