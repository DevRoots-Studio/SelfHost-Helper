# ADR-0049: Any app can be set up by hand: its runtime, commands, port kind and time to start

- **Status:** Accepted
- **Date:** 2026-12-05
- **Deciders:** Dead Signal

## Context

Detectors (09-detection-pipeline) recognise Node.js, Python, Go, Java, .NET, Ruby, PHP, Rust and
static sites. Anything else (a Minecraft server, a Discord bot written in Lua, a vendor's binary)
ended at "We couldn't tell what this is", with no way forward. The engine could already run a
hand-written plan (`detector: "custom"`, no runtime means commands come from PATH), and app
settings could edit commands, but neither the Add app flow nor settings let a person say what the
app needs or how it answers. Game servers also take minutes to generate a world on first start,
longer than the fixed 60 s the engine waits for a port.

## Decision

- **Add app never dead-ends.** When nothing is recognised, the review step becomes a form to write
  the app up: what it is (a program, or static files), what it **needs** (one of the engine's
  runtimes at a version, or none), install and build steps, the start command, what it **answers
  on** (HTTP, another kind of TCP server, or nothing), its **time to start**, and its working
  folder. A recognised app gets a **Change it** button opening the same form on the found plan.
- **The same form in app settings** (Commands), so everything set at Add app stays changeable.
- **`RUNTIME_CHOICES`** in `@selfhost/contracts` lists the runtimes a person can pick, with the
  version each detector defaults to; a version left at its default is `flexible` (any supported
  one will do). A daemon test fails if a choice has no native provider or Docker image, or the
  engine gains a runtime the list doesn't offer.
- **`plan.startTimeoutSeconds`** (10–1800, unset = 60) is how long a deployment waits for the port.
  Readiness stays a plain TCP connect, so any kind of server works.
- **Edits keep what still fits:** settings, notes and the package manager stay; a package manager
  is dropped when the runtime changes, and a health check when the ports change (it names them).
  An edited plan is `custom`; one edited back to the found plan keeps its detector.
- **Permissions don't change:** running commands detection didn't propose needs
  `SERVICE_EDIT_COMMANDS`, as before, at Add app and in settings.

## Consequences

- Anything that runs from a command line can be hosted, without a driver or detector for it.
- Ports are still one per service, given as `PORT` and `${PORT}` in start arguments; an app that
  can't be told its port has its port set to the one it uses.
- Several ports per service (a game port plus a query port) remain future work.
