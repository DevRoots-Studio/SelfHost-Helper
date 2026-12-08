# ADR-0059: The engine is one executable, installed apart from the desktop app

- **Status:** Accepted, being implemented (see "Steps"). Supersedes ADR-0057 and the engine half
  of ADR-0032 once the desktop app stops shipping the engine.
- **Date:** 2026-12-08
- **Deciders:** Dead Signal

## Context

v1.0.0 shipped the engine inside the desktop app: a Node executable (127 MB) and the daemon
deployed with its `node_modules` (about 5,300 files). On Windows that went wrong in two ways:

- pnpm's nested layout made paths of about 250 characters on their own, past Windows' 260 once
  installed, and the installer left those files out. The integrity check (ADR-0032) then refused
  the engine.
- The app copied the engine out of its folder (ADR-0057) synchronously before opening its window,
  so the first start sat for minutes while an antivirus scanned every file.

v1.0.0 was pulled back to a pre-release. Beyond those bugs, shipping a runtime and a module tree
to users is the wrong shape: thousands of files to copy, scan, hash and keep intact, and an
engine that can only be installed by installing the desktop app, although it's meant to run on
servers too (04-client, 03-daemon).

## Decision

- **The engine is one executable, `selfhost`** (`selfhost.exe` on Windows), compiled with Bun's
  `bun build --compile` from `apps/engine`. It holds the daemon, the supervisor, the static file
  server and the CLI, and runs itself for each:
  - `selfhost serve`: the engine
  - `selfhost supervisor`: the supervisor (ADR-0013), started by the engine
  - `selfhost static-server <root>`: a static site's server, started by the supervisor
  - `selfhost status | pair | tools`: the command line (ADR-0026)

  The native addons (SQLite, the keychain) and the database migrations are embedded. No Node and
  no `node_modules` ship. The executable is about 120 MB, about 40 MB compressed.
- **The same code still runs under Node** for development and tests. What differs is passed in,
  not detected: the single file gives the daemon its version and how to run itself
  (`DaemonConfig.selfLaunch`), and tells `@selfhost/db` where the embedded migrations are. With
  `selfLaunch`, Node apps don't fall back to the engine's own executable when Node can't be
  downloaded, because it isn't Node.
- **Each OS's engine is compiled on that OS** (CI's matrix), since the embedded native addons
  are the ones `pnpm install` put there. CI compiles it on Windows, macOS and Linux and runs it
  (`apps/engine/scripts/smoke.mjs`): it starts, a Node app and a static site deploy and answer,
  and `selfhost status` talks to it.
- **The engine installs on its own**, per user (it runs that user's apps with their tools and
  files), and starts at login. The desktop app is a separate install that connects to engines;
  when this computer has none, it offers to install one.

## Steps

1. The single-file engine, compiled and checked by CI on every OS (this ADR's first PR).
2. `selfhost install`, `uninstall`, `start` and `stop`. Installing copies the executable to
   `%LOCALAPPDATA%\Programs\SelfHost Engine\selfhost.exe` on Windows (added to the user's PATH
   and to Settings → Apps) or `~/.local/bin/selfhost` elsewhere, registers the login start and
   starts it. Double-clicking the downloaded `.exe` on Windows installs it. The login start is
   the Run key on Windows, running `selfhost start` inside `conhost.exe --headless` so the
   console program opens no window; a launchd agent on macOS and a `systemd --user` unit on
   Linux run `selfhost serve`. Where there's no user session (a container), installing says it
   won't start at login and goes on. Uninstalling stops the engine, then each app through the
   supervisor, then the supervisor, removes the login start and the executable, and keeps the
   data. CI installs and uninstalls it on every OS.
2b. `selfhost update [--check]`. Every release carries the engine per OS
   (`selfhost-<version>-<os>-<arch>`, `.exe` on Windows) and `engine.json`, which lists them
   with their SHA-256 and size, signed with the release key (`engine.json.sig`, Ed25519 over the
   file's bytes). Release builds have the key's public half built in. Updating reads the Latest
   release's list, refuses it without a valid signature, downloads this OS's file, checks it
   against the list and runs its `--version`, then stops the engine, swaps the file and starts
   it again; the apps keep running under the supervisor. `SELFHOST_RELEASES_URL` points it at a
   mirror, whose files must still carry the signature. The code that reads and checks the list
   is in `@selfhost/client-sdk/node`, for the desktop app too.
3. The desktop app stops shipping the engine. Installers carry the app and its interface only
   (no Node, no `node_modules`). An installed app runs the engine where `selfhost install` puts
   it (`selfhost serve`, logging to the engine's own `engine.log`). When it isn't there, the
   start screen offers **Install the engine**: the app reads the Latest release's `engine.json`,
   refuses it without the release key's signature (whose public half is built into the app),
   downloads this OS's file, checks it against the list, and runs its `install`. When the running
   engine is older than the app (after the app updated), the app runs the engine's `update`.
   Replaced: the engine copies (ADR-0057), the folder's file list (ADR-0032's manifest; the
   signed `engine.json` does its job), the swap after an update (ADR-0058) and the app's own
   login start (ADR-0055; the engine registers itself). The app removes what v1.0.0 left of
   them: the copies, the Windows Run value `SelfHost Helper engine` (an old one runs the app with
   `--start-engine`, which now only removes it), the systemd unit `selfhost-helper-engine.service`,
   and the launchd agent while it still runs a copy. Uninstalling the app leaves the engine,
   which has its own uninstall.
4. Releases publish the engine per OS beside the desktop app's installers (done with 2b: each
   compiled with the release key and run by the smoke test before the draft is made).

## Consequences

- No long paths, no thousands of files to copy or scan, and one file to sign and check.
- Servers get the engine without the desktop app.
- The engine depends on Bun's Node compatibility. The whole engine ran on it unchanged apart
  from reading files beside its code (its version, the migrations) and starting its own
  scripts, which are now passed in.
- A later rewrite of the engine in another language can replace the executable behind the same
  API without changing how it's installed.

## Alternatives considered

- **Node's single executable applications:** still Node inside one file, but Node marks it as in
  active development, and native addons have to be written to a temporary file and loaded with
  `process.dlopen()` at every start.
- **Keep shipping Node and `node_modules`, flat** (the fix in #146): it works, but keeps the
  thousands of files and the engine tied to the desktop app.
- **Rewrite the engine (Rust or another language):** smaller and lighter, and still open; it's a
  rewrite, while this ships the engine we have. The API stays the same, so a rewrite can come
  later behind it.
