# ADR-0058: The app swaps an older engine for its own after an update

- **Status:** Accepted (implements "Bundled daemon: updated by the client" in 13)
- **Date:** 2026-12-07
- **Deciders:** Dead Signal

## Context

The engine outlives the app (ADR-0014) and runs from a copy per version (ADR-0057), so
installing an app update leaves the engine from before running. Doc 13 says the client updates
the bundled daemon after the client updates, and apps keep running (ADR-0013). Two engines can't
run at once: one per data folder (03-daemon).

## Decision

- **`system.shutdown`** asks the engine to stop. Access is `local`: no token, but only over the
  local pipe, which only the engine's own OS user can open. That user could already stop the
  process. The engine answers first, then closes cleanly (Nest's shutdown hooks) and exits with
  code 0, so login agents don't start it again. It doesn't send itself a signal, because on
  Windows that ends the process without running the shutdown hooks. API version 1.1 adds it.
- **When the installed app opens** and an engine already answers, it reads that engine's version
  from `system.hello`. The stage writes the release version into the engine's `package.json`,
  so the engine reports the same version as its app.
  - **Older than the app:** ask it to stop, wait until the pipe no longer answers (30 s at most),
    then start the app's own copy. If it doesn't stop, the app doesn't start a second engine. It
    says to restart the computer: the login agent already points at the new copy.
  - **The same:** nothing to do.
  - **Newer** (the app was downgraded): left alone, because its database may already be
    migrated past what the app's engine knows.
  - **Older than API 1.1** (no `system.shutdown`): left alone. The new copy starts at the next
    login.
- **The supervisor isn't stopped.** It keeps running from its own copy (ADR-0057 never removes a
  copy in use), and the new engine reconnects to it over the versioned protocol (ADR-0013).

## Consequences

- An update reaches the engine the first time the updated app opens. Electron's updater restarts
  into the new version, so for auto-updates that happens right away.
- Engines from before API 1.1 can't be swapped while running. None were released.
- A supervisor upgrade, when one is ever needed, still needs its own controlled restart
  (ADR-0013).

## Alternatives considered

- **Stop the old engine by its process id** (from `daemon.lock`). On Windows that ends it
  without its shutdown hooks, and it needs the data folder's location, which the app otherwise
  doesn't use.
- **Start the new engine first, then have the old one exit,** as 13 sketched. The data folder
  lock allows one engine at a time, and both would want the same pipe.
