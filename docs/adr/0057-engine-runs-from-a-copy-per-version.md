# ADR-0057: The engine runs from a copy per version, outside the app

- **Status:** Accepted (changes where ADR-0055's agents start the engine from)
- **Date:** 2026-12-07
- **Deciders:** Dead Signal

## Context

The installed app ships its engine (its own Node, the daemon and the supervisor) in
`resources/selfhost`, and used to run it from there. The engine and the supervisor outlive the
app (ADR-0013, ADR-0014), which breaks updates:

- **Windows:** electron-builder's installer looks for every process whose executable is inside
  the install folder and stops it (`allowOnlyOneInstallerInstance.nsh`, `Stop-Process` on
  `$INSTDIR*`). Every update would stop the engine and the supervisor, and with the supervisor
  every app it runs. That's the restart ADR-0013 exists to avoid. Even if the installer didn't
  stop them, it couldn't replace a running `node.exe`.
- **Linux AppImage:** the app runs from a temporary mount that goes away when the app quits, so
  an engine started from it loses its files. That's why ADR-0055 registered no login agent for
  AppImages.
- **macOS:** replacing the app while the engine runs from it swaps files under a running
  program, and the daemon loads some of its modules later.

## Decision

- **A copy per version.** Before the engine first starts, the installed app copies
  `resources/selfhost` to `<engine home>/<version>/`, unless a copy for that version is already
  there, and runs it from there. The supervisor runs from the same copy (it's the engine's own
  Node). The login agents (ADR-0055) start the copy too.
- **Engine home:**
  - Windows: `%LOCALAPPDATA%\SelfHost Helper\engine`. Local, because binaries don't belong in a
    roaming profile.
  - macOS: `~/Library/Application Support/SelfHost Helper/engine`.
  - Linux: `$XDG_DATA_HOME/selfhost-helper/engine` (`~/.local/share/…`).
- **Copied safely:** into a temporary folder, then renamed into place, so a copy that didn't
  finish is never used.
- **Checked:** the copy is checked against the signed list of files (ADR-0032) each time the
  app prepares it. A damaged copy is set aside and copied again once. If a fresh copy fails too,
  the app itself is damaged, and the start screen says to reinstall.
- **Old copies:** the app keeps the current copy and the most recent other one, because a login
  agent may start the previous engine before the app first opens after an update. It removes the
  rest by renaming each folder away and then deleting it. On Windows, renaming fails as a whole
  while a program in the folder runs, such as a supervisor started by an older engine. So a
  folder in use is left alone instead of half-deleted, and the next start tries again.
- **AppImages get a login agent** (a `systemd --user` unit, as deb and rpm do), now that the
  engine no longer runs from the mount.
- **Order:** the app prepares the copy before it registers the login agent, so the agent never
  points at a copy that doesn't exist yet. That also happens while an older engine still runs.

## Consequences

- Updates no longer touch the running engine or supervisor, so apps keep running through an app
  update on every system.
- An older engine keeps running after the app updates until it's swapped for the new one. The
  app does that next (13, "Bundled daemon: updated by the client after the client updates").
- About 175 MB more disk per kept version (two at most), and a few seconds' copy the first time
  each version starts (minutes on Windows while an antivirus scans each file). The copy, its
  check and removing old copies are asynchronous, so the app's window never waits for them;
  v1.0.0 copied synchronously before opening its window.
- Every engine path has to fit Windows' 260 characters under the copy's folder and the app's
  own: the engine ships a flat `node_modules` (pnpm's `node-linker=hoisted`), and the stage
  script fails a build with a path over 160 characters. v1.0.0 shipped pnpm's nested layout,
  whose longest paths (about 250 characters on their own) the Windows installer left out.
- Uninstalling on Windows stops what runs from the copies (the engine, the supervisor and its
  apps), removes them and the login item, but not during the uninstall an update runs first
  (`apps/client/build/installer.nsh`). The engine's data stays, like the app's. macOS and Linux
  have no uninstaller hook: the copies and the login agent stay until removed by hand.

## Alternatives considered

- **Mark the engine's processes so the installer skips them.** The installer matches on the
  executable's folder, and its template has no way to exclude some. It also still couldn't
  replace a running `node.exe`.
- **Stop apps for every update.** That contradicts ADR-0013.
- **Install the engine as its own package with its own updater.** Two update paths and two
  installers for one product, for the same result.
