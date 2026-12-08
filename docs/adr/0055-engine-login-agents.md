# ADR-0055: How the engine starts at login on each system

- **Status:** Superseded by ADR-0059 (the engine registers its own login start)
- **Date:** 2026-12-07
- **Deciders:** Dead Signal

## Context

ADR-0014 makes a per-user background agent the default: the engine starts when the person logs
in, so apps set to start with the computer come back after a reboot without anyone opening the
app. Until now only the app started the engine, when it opened.

ADR-0014 named Task Scheduler, a launchd user agent and a `systemd --user` unit. Building them
turned up three problems:

- On Windows, the engine's Node is a console program, so running it at login directly leaves a
  console window open. "At logon" tasks also often need administrator rights to create.
- An AppImage runs from a temporary mount that's gone once the app quits, so there's no stable
  path to the bundled engine.
- launchd and systemd restart a failed engine. An engine that finds another one already running
  exited with code 1, so it would be restarted in a loop.

## Decision

- **macOS:** a launchd user agent, `~/Library/LaunchAgents/com.selfhosthelper.engine.plist`. It
  runs the bundled Node and daemon at load, and `KeepAlive` restarts it only when it exits
  unsuccessfully.
- **Linux (deb, rpm):** a `systemd --user` unit, `selfhost-helper-engine.service`, enabled for
  `default.target`, with `Restart=on-failure`.
- **Linux (AppImage):** nothing is registered. The app starts the engine when it opens, as
  before. *Superseded by ADR-0057:* the engine now runs from a copy outside the AppImage, so
  AppImages get the same `systemd --user` unit.
- **Windows:** the per-user Run key, written by Electron (`app.setLoginItemSettings`, named
  "SelfHost Helper engine"). It runs the app itself with `--start-engine`: the app starts the
  engine detached, exactly as when it opens, then quits without a window. It shows in Task
  Manager's Startup apps, where it can be turned off.
- **An engine that finds another one running exits with code 0**
  (`EngineAlreadyRunningError`). Nothing failed, so nothing restarts it.
- **When:** the installed app registers the agent each time it decides this device runs its own
  engine (not for devices that only join workspaces on other computers). Registering is
  idempotent, so an update that moved the engine brings the agent up to date. It never starts a
  second engine at once: the agent first runs at the next login.
- **Its log** is the app's `engine.log`, created `0600` before launchd or systemd would create it
  readable by others, since it can hold the owner setup code.
- `SELFHOST_NO_LOGIN_AGENT=1` skips registering. A setting for ADR-0014's other modes (only
  while the app runs, or a system service) is still to come.

## Consequences

- On Windows the engine isn't restarted after a crash until the next login or the next time
  the app opens. The supervisor keeps apps running meanwhile (ADR-0013).
- Uninstalling leaves the agent behind, pointing at an engine that's gone. launchd and systemd
  then fail quietly at login, and Windows skips a Run entry whose program is missing. Removing
  it on uninstall comes with the settings for the other modes.
- The engine's `PATH` at login is the one the app had when it registered the agent, so it finds
  the same tools as when the app starts it.
