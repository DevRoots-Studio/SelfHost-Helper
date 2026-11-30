import type { PlanEnvVar, Step } from "@selfhost/domain";
import { HOST_PLACEHOLDER as HOST, PORT_PLACEHOLDER as PORT } from "@selfhost/plugin-sdk";

export interface PhpContext {
  files: ReadonlySet<string>;
  /** composer.json's `require` and `require-dev` package names. */
  packages: ReadonlySet<string>;
}

export interface FrameworkPlan {
  /** "a Laravel app" */
  what: string;
  start?: Step;
  build?: Step[];
  env?: PlanEnvVar[];
  warnings?: string[];
}

export interface Framework {
  id: string;
  matches(ctx: PhpContext): boolean;
  plan(ctx: PhpContext): FrameworkPlan;
}

/** PHP's built-in web server, serving `docroot`. */
export const builtInServer = (docroot: string): Step => ({
  command: "php",
  args: ["-S", `${HOST}:${PORT}`, "-t", docroot],
});

/**
 * Laravel's first-run setup, as `php -r` so it needs no shell: a .env from .env.example when
 * there's none, an APP_KEY when it's empty (never replaced, or sessions and encrypted data would
 * be lost), and the SQLite file when that's the database and it doesn't exist yet.
 */
export const LARAVEL_SETUP = [
  "if (!file_exists('.env') && file_exists('.env.example')) copy('.env.example', '.env');",
  "$env = file_exists('.env') ? file_get_contents('.env') : '';",
  "if (!preg_match('/^APP_KEY=\\S+/m', $env)) passthru(escapeshellarg(PHP_BINARY) . ' artisan key:generate --force --no-interaction', $code);",
  "if (preg_match('/^DB_CONNECTION=sqlite\\s*$/m', $env) && !preg_match('/^DB_DATABASE=\\S/m', $env) && is_dir('database') && !file_exists('database/database.sqlite')) touch('database/database.sqlite');",
  "exit($code ?? 0);",
].join(" ");

/** Most specific first. */
export const FRAMEWORKS: readonly Framework[] = [
  {
    id: "laravel",
    matches: (ctx) => ctx.packages.has("laravel/framework") && ctx.files.has("artisan"),
    plan: () => ({
      what: "a Laravel app",
      build: [
        { command: "php", args: ["-r", LARAVEL_SETUP] },
        { command: "php", args: ["artisan", "migrate", "--force", "--no-interaction"] },
      ],
      start: { command: "php", args: ["artisan", "serve", `--host=${HOST}`, `--port=${PORT}`] },
      warnings: [
        "Each deploy runs the database migrations (php artisan migrate). Remove that step if the database isn't ready yet.",
        "It runs on PHP's built-in server through artisan serve, which is fine for a few users.",
      ],
    }),
  },
  {
    id: "symfony",
    matches: (ctx) =>
      ctx.packages.has("symfony/framework-bundle") && ctx.files.has("public/index.php"),
    plan: () => ({
      what: "a Symfony app",
      start: builtInServer("public"),
      warnings: ["It runs on PHP's built-in server, which is fine for a few users."],
    }),
  },
  {
    id: "slim",
    matches: (ctx) => ctx.packages.has("slim/slim") && ctx.files.has("public/index.php"),
    plan: () => ({ what: "a Slim app", start: builtInServer("public") }),
  },
];

/** A plain PHP site: `public/` when it has an index.php, else the folder itself. */
export function genericPlan(ctx: PhpContext): FrameworkPlan | undefined {
  if (ctx.files.has("public/index.php")) {
    return { what: "a PHP app", start: builtInServer("public") };
  }
  if (ctx.files.has("index.php")) {
    const wordpress = ctx.files.has("wp-load.php");
    return {
      what: wordpress ? "a WordPress site" : "a PHP site",
      start: builtInServer("."),
      warnings: [
        "Every file in the folder can be downloaded, .env and composer.json included. Keep secrets outside it, or move the site into a public folder.",
      ],
    };
  }
  return undefined;
}
