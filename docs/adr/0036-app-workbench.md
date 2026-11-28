# ADR-0036: App workbench — files, console and Cloudflare tunnels

- **Status:** Accepted
- **Date:** 2026-11-28

## Context

V0 had a small editor, a file tree, a terminal and Cloudflare tunnels per app (16-v0-feature-parity). V1 needs them
back without turning the engine into a remote shell for anyone who can see an app, and without letting a path or a
command escape the app's folder by accident.

## Decision

- **Files (`files.*`).** List, read, write, create, rename and delete inside the app's folder only. Every path is
  relative; `resolveInside` rejects `..`, absolute paths and symlinks that point outside (checked with `realpath`).
  Files over 2 MB or that look binary are shown but not editable. A save carries the `modifiedAt` it was opened with
  and fails with `CONFLICT` if the file changed meanwhile; the client then offers Reload or Overwrite. Needs
  `FILES_READ` / `FILES_WRITE`; writes are audited.
- **Console (`terminal.*`).** Commands, not a full PTY: each command runs with the system shell in the app's folder,
  with the app's environment (secrets decrypted) and its runtime on `PATH`. Output is kept per app (5000 lines, 30
  sessions, 3 running at once) and polled with a cursor; secret values are masked. Stdin can be sent to a running
  command, and kill stops the whole process tree. Needs `TERMINAL_OPEN`, which the default Developer role does not
  have; every command is audited.
- **Tunnels (`tunnels.*`).** One tunnel per app, run by the engine as a `cloudflared` child process. *Quick* mode
  needs no account and gives a random `trycloudflare.com` address; *token* mode runs a tunnel from the user's
  Cloudflare account (token stored encrypted). `cloudflared` comes from `SELFHOST_CLOUDFLARED`, a managed copy in the
  data folder, `PATH`, or is downloaded from its GitHub releases. Crashes restart up to five times with backoff;
  tunnels marked *start with the engine* resume when it starts. Viewing needs `EXPOSURE_VIEW`, changes
  `EXPOSURE_MANAGE`.
- **App look.** Apps get an optional palette color and icon (`projects.update`, `PROJECT_EDIT`), shown in the
  sidebar, on cards and on the app page.
- **Client.** The app page has Overview, Console, Code, Tunnel, Deployments and Settings tabs. The editor is
  CodeMirror 6 (small, modular, themable with our tokens) instead of Monaco; open files and unsaved edits live in a
  per-app store outside React so they survive tab switches.

## Consequences

- No interactive programs that need a TTY (e.g. `vim`, prompts that read raw keys); line-based input works.
- Tunnels stop with the engine and come back with it. Quick addresses change on each start.
- Language servers, git integration and drag-and-drop in the tree are future work.
