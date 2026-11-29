# ADR-0039: The engine's own computer signs its owner in again over the local pipe

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

The desktop app keeps each device's refresh token sealed by the OS keychain (ADR-0008). That
token can become unreadable even though nothing is wrong with the device:

- On some Linux desktops the keychain gets a new key with each login session. A shared
  school or lab computer is one example.
- The keychain can be locked or reset.
- Without a keychain, tokens only live in memory and are gone after a restart.

The app then showed "This device must be paired again", but the engine already had an owner, so
there was no setup code to pair with. The owner was locked out of the engine on their own
computer.

## Decision

- **`auth.signInLocally`** gives the owner a new session without a token. It is a `local`
  procedure, so it answers only on the per-user pipe or socket (ADR-0010), never over the
  network.
  - **With a device id:** if that is one of the owner's devices and it isn't revoked, it gets a
    fresh refresh token and keeps its identity. Its unused old tokens are **expired**, not
    marked as used. If a copy turns up later (the keychain unlocks again), it is just expired;
    it doesn't count as theft, which would revoke the device.
  - **A revoked device, or another member's device,** is refused.
  - **Without a device id,** a new owner device is paired.
  - Every sign-in is recorded in the activity log as `device.signed_in_locally`.
- **The app uses it on its own.** When a connection to this computer's engine has no usable token
  (unreadable, missing, or rejected), the broker signs in again with the saved device id before
  the call, and once more if the engine rejects the session. Calls made in parallel share one
  sign-in. The page never sees the error. Remote engines are unchanged: there, a lost token
  still means a new invite.

## Consequences

- Owners aren't locked out of their own engine by a keychain that changed. On computers without
  a keychain, the app keeps working across restarts instead of asking to pair each time.
- Anyone who can open the per-user pipe can now act as the owner. That is the same person: the
  pipe is reachable only by the OS user who runs the engine, and that user can already read the
  engine's database and data folder. This is the "recovery needs access to the host" promised in
  ADR-0008, without a separate command.
- Revoking a device still works. The local app won't bring a revoked device back.
