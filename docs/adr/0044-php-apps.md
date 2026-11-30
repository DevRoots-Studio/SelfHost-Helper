# ADR-0044: PHP apps run on a managed PHP and Composer

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

PHP is part of roadmap item 1 ("more languages"). The PHP project publishes binaries only for
Windows, and Linux distributions ship whatever PHP their release froze, often without the
extensions apps need. Composer, PHP's package manager, is a single `.phar` that needs PHP with
openssl, curl and zip.

## Decision

- **Where PHP comes from:**
  - **Linux and macOS:** static-php-cli's builds from `dl.static-php.dev`, a single static
    `php` with the extensions most apps need (PDO for MySQL, PostgreSQL and SQLite, mbstring,
    openssl, curl, gd, zip, sockets, redis …; no intl). The site publishes no checksums, so a
    pinned table (`php-install.ts`) holds one build per minor (8.5, 8.4, 8.3) and platform with
    SHA-256s computed from the files.
  - **Windows:** the PHP project's own non-thread-safe x64 build. Its `releases.json` lists each
    minor's latest build with its official SHA-256, and superseded zips move elsewhere, so it's
    read at deploy time (cached for an hour). The zip turns on no extensions, so a `php.ini`
    beside `php.exe` enables curl, fileinfo, gd, intl, mbstring, openssl, PDO, sqlite3 and zip.
  - Builds are kept at `<dataDir>/runtimes/php/<version>`. Offline, an installed build of the
    minor is used. `SELFHOST_PHP_MIRROR` and `SELFHOST_PHP_WINDOWS_MIRROR` point at mirrors.
- **Composer is pinned** (2.11.2, with the SHA-256 that getcomposer.org and GitHub both
  publish), like uv. It's kept at `<dataDir>/tools/composer/<version>` with a `composer` shim
  (and `composer.bat`) beside it, so the console's shell finds it too. Plan steps run it as
  `php composer.phar` with the managed PHP.
- **Kept apart from the user's setup:** Composer's home and cache go to
  `<dataDir>/cache/composer`. `PHPRC` and `PHP_INI_SCAN_DIR` are cleared, so the system's
  php.ini and conf.d aren't read. Packages go to the app's own `vendor`, and `vendor/bin` is on
  PATH.
- **Picking a version:** `.php-version`, then composer.json's `config.platform.php`, then
  `require.php`.
  - **Constraints** (`^8.2`, `~8.2.0`, `>=8.1 <8.4`, `8.3.*`, `||`) are read at minor
    precision. The default, 8.4, is picked when allowed, else the newest supported minor that
    fits.
  - **A constraint nothing managed fits** keeps its own minor, so the plan says it can't be
    downloaded. It then runs on the computer's PHP of that minor, or in Docker.
- **Detection:**
  - **Laravel:**
    - A first-run setup step, written as `php -r` so it needs no shell: `.env` from
      `.env.example` if missing; `APP_KEY` generated only when empty, never replaced (that
      would end sessions and lose encrypted data); and the SQLite file created when it's the
      database.
    - Then `php artisan migrate --force` (the plan warns that it runs on each deploy), and
      `php artisan serve`.
    - Its `.env.example` isn't turned into required settings, because the `.env` holds them.
  - **Symfony and Slim, plain apps with `public/index.php`:** PHP's built-in server serving
    `public`.
  - **Sites with `index.php` at the root** (WordPress …): served from the folder itself, with a
    warning that every file there, `.env` included, can be downloaded.
  - **Extensions:** a composer.json `ext-*` requirement the managed build lacks is explained.
- **The built-in server answers four requests at once** (`PHP_CLI_SERVER_WORKERS=4`, not on
  Windows, where it can't fork). That's fine for a self-hosted app with a few users. PHP-FPM
  behind a web server isn't managed yet.
- **Docker** uses `docker.io/library/php:<version>-cli` with Composer copied from the official
  `composer` image at the pinned version, plus git and unzip.
- **The editor** highlights PHP (`@codemirror/lang-php`).

## Consequences

- Laravel, Symfony and plain PHP apps run on a fresh machine with nothing installed.
- Apps needing intl (or other missing extensions) on Linux and macOS need Docker or the
  computer's own PHP.
- The static builds' patch versions move forward with SelfHost Helper releases. The Windows
  build follows the PHP project's latest patch of the minor.
