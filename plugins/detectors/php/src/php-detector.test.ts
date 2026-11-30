import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { phpDetector } from "./php-detector.js";
import { pickForConstraint, resolvePhpVersion, satisfies } from "./rules/php-version.js";

const detect = (files: Record<string, string>) => phpDetector.detect(memorySnapshot(files));
const tcp = { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 };
const composerJson = (o: object) => JSON.stringify(o);

describe("PHP versions", () => {
  it("reads Composer constraints", () => {
    expect(satisfies("8.4", "^8.2")).toBe(true);
    expect(satisfies("9.0", "^8.2")).toBe(false);
    expect(satisfies("8.1", "^8.2")).toBe(false);
    expect(satisfies("8.3", "~8.2.0")).toBe(false);
    expect(satisfies("8.2", "~8.2.0")).toBe(true);
    expect(satisfies("8.5", "~8.2")).toBe(true);
    expect(satisfies("8.4", ">=8.1 <8.4")).toBe(false);
    expect(satisfies("8.3", ">=8.1,<8.4")).toBe(true);
    expect(satisfies("8.3", ">= 8.1")).toBe(true);
    expect(satisfies("8.4", "^7.4 || ^8.0")).toBe(true);
    expect(satisfies("8.4", "^7.4|^8.0")).toBe(true);
    expect(satisfies("8.3", "8.3.*")).toBe(true);
    expect(satisfies("8.4", "8.3.*")).toBe(false);
    expect(satisfies("8.4", "*")).toBe(true);
  });

  it("picks the default when allowed, else the newest that fits", () => {
    expect(pickForConstraint("^8.2")).toBe("8.4");
    expect(pickForConstraint(">=8.5")).toBe("8.5");
    expect(pickForConstraint("~8.3.0")).toBe("8.3");
    expect(pickForConstraint("^7.4")).toBeUndefined();
    expect(resolvePhpVersion({ phpVersionFile: "8.3\n", requirePhp: "^8.4" })).toEqual({
      version: "8.3",
      source: ".php-version",
    });
    expect(resolvePhpVersion({ platformPhp: "8.2.10", requirePhp: "^8.1" })).toEqual({
      version: "8.2.10",
      source: "config.platform.php",
    });
    expect(resolvePhpVersion({ requirePhp: "^7.4" })).toEqual({
      version: "7.4",
      source: "require.php",
    });
    expect(resolvePhpVersion({})).toEqual({ version: "8.4", source: "default" });
  });
});

describe("php detector", () => {
  it("ignores folders with no composer.json or index.php", async () => {
    expect(await detect({ "index.html": "<h1>hi</h1>" })).toBeNull();
    expect(await detect({ "src/lib.php": "<?php" })).toBeNull();
  });

  it("plans a Laravel app with its first-run setup and migrations", async () => {
    const detection = await detect({
      "composer.json": composerJson({
        name: "acme/blog",
        require: { php: "^8.2", "laravel/framework": "^12.0" },
      }),
      "composer.lock": "{}",
      artisan: "#!/usr/bin/env php",
      "public/index.php": "<?php",
      ".env.example": "APP_KEY=\nDB_CONNECTION=sqlite\n",
    });
    expect(detection).toMatchObject({ confidence: 0.9, specificity: 2, suggestedName: "blog" });
    expect(detection?.plan).toMatchObject({
      detector: "php",
      runtime: { name: "php", version: "8.4", source: "managed" },
      packageManager: "composer",
      install: [
        {
          command: "composer",
          args: ["install", "--no-interaction", "--prefer-dist", "--optimize-autoloader"],
        },
      ],
      build: [
        { command: "php", args: ["-r", expect.stringContaining("key:generate")] },
        { command: "php", args: ["artisan", "migrate", "--force", "--no-interaction"] },
      ],
      start: { command: "php", args: ["artisan", "serve", "--host=${HOST}", "--port=${PORT}"] },
      env: [],
      healthCheck: tcp,
    });
  });

  it("serves Symfony and plain apps from public/ with PHP's built-in server", async () => {
    const symfony = await detect({
      "composer.json": composerJson({ require: { "symfony/framework-bundle": "7.3.*" } }),
      "composer.lock": "{}",
      "public/index.php": "<?php",
      ".env.example": "DATABASE_URL=\nPORT=8000\n",
    });
    expect(symfony?.explanation[0]).toBe("This is a Symfony app.");
    expect(symfony?.plan).toMatchObject({
      start: { command: "php", args: ["-S", "${HOST}:${PORT}", "-t", "public"] },
      env: [{ key: "DATABASE_URL", required: true }],
    });
    const plain = await detect({ "public/index.php": "<?php echo 'hi';" });
    expect(plain).toMatchObject({ confidence: 0.5 });
    expect(plain?.plan).toMatchObject({
      install: [],
      start: { args: ["-S", "${HOST}:${PORT}", "-t", "public"] },
    });
    expect(plain?.plan.packageManager).toBeUndefined();
  });

  it("warns that a site served from its own folder exposes every file", async () => {
    const detection = await detect({ "index.php": "<?php", "wp-load.php": "<?php" });
    expect(detection?.explanation[0]).toBe("This is a WordPress site.");
    expect(detection?.plan.start?.args).toEqual(["-S", "${HOST}:${PORT}", "-t", "."]);
    expect(detection?.warnings[0]).toMatch(/Every file in the folder can be downloaded/);
  });

  it("explains missing extensions, unsupported versions and a missing lockfile", async () => {
    const detection = await detect({
      "composer.json": composerJson({
        require: { php: "~8.1.0", "ext-intl": "*", "ext-mbstring": "*" },
      }),
      "public/index.php": "<?php",
    });
    expect(detection?.plan.runtime).toEqual({ name: "php", version: "8.1", source: "managed" });
    expect(detection?.warnings).toEqual([
      "There's no composer.lock, so installs may pick newer package versions.",
      "PHP 8.1 can't be downloaded here (only 8.5, 8.4, 8.3). It runs on a PHP 8.1 already on this computer, or in Docker.",
      "It needs PHP extensions the downloaded PHP may not have (intl). If the install stops on them, run it in Docker.",
    ]);
    const old = await detect({ "index.php": "<?php", ".php-version": "7.4" });
    expect(old?.warnings).toContain(
      "PHP 7.4 can't be downloaded here (only 8.5, 8.4, 8.3). It runs on a PHP 7.4 already on this computer, or in Docker.",
    );
  });
});
