# ADR-0054: Windows pipe names end with a per-user secret

- **Status:** Accepted (amends ADR-0010 and ADR-0013 on Windows)
- **Date:** 2026-12-07
- **Deciders:** Dead Signal

## Context

The engine listens on a local pipe (ADR-0010), and so does the supervisor that owns native app
processes (ADR-0013). On Unix they are sockets in owner-only folders. On Windows they were
named pipes called `selfhost-daemon-<user>` and `selfhost-supervisor-<user>`.

Windows has one named-pipe namespace for every account on a computer. On a computer shared by
several accounts, another account could create `\\.\pipe\selfhost-daemon-<user>` before the
engine starts. The app would then send it the owner's access token, and the engine would send
app secrets to a fake supervisor. Node can't check who owns a pipe server, and can't ask for
`FILE_FLAG_FIRST_PIPE_INSTANCE`, so the client can't tell a fake pipe from the real one.

## Decision

- On Windows, both pipe names end with a **per-user secret**: 128 random bits as hex
  (`selfhost-daemon-<user>-<secret>`). Another account can't create a pipe it can't name.
- The secret is kept in **`%LOCALAPPDATA%\SelfHost Helper\pipe-secret`**. That folder inherits
  the user profile's permissions (the user, SYSTEM and administrators), so other accounts can't
  read it. It's local, not roaming: a pipe name only means something on one computer.
- **Whoever needs it first makes it:** the app, the CLI or the engine. It's
  written with `wx`, so two programs starting at once agree: the second reads the first one's.
  A damaged file is replaced.
- The naming stays pure in `@selfhost/contracts` (`localPipeName`, `pipeSecretFile`), which has
  no I/O. Reading and creating the file is `localPipeSecret` in `@selfhost/client-sdk/node`, the
  Node-side "talk to the local engine" entry, used by the app, the CLI and the engine.
- The **supervisor** gets its pipe from the engine that starts it (`SELFHOST_SUPERVISOR_PIPE`).
  On Windows, started without one, it refuses to run rather than listen on a name another
  account could guess.
- Unix doesn't change: its sockets are already protected by their folders.
- `SELFHOST_LISTEN`, `SELFHOST_LOCAL_PIPE` and `SELFHOST_SUPERVISOR_PIPE` still override the
  names, for tests and throwaway engines.

## Consequences

- Administrators can still read the secret. They can already read or replace anything the user
  runs, so that's no new exposure.
- Deleting the file gives the next program a new secret. An engine already running keeps
  listening on the old name, and the app won't find it until it restarts. The file is never
  removed by the app.
- V1 isn't released, so there's no migration from the old names. An engine started before this
  change has to be restarted once.
