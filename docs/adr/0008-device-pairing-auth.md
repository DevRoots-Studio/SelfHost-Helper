# ADR-0008: Authentication by device pairing and rotating tokens

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Daemons may be exposed to the internet. Non-developers must not have to manage passwords for machines, and members of a
team must be individually revocable.

## Decision

- **Bootstrap:** on first start the daemon generates a one-time **owner setup code** (printed to its console/log, shown by
  `selfhost pair`, and shown automatically to a client connecting over the local pipe). Redeeming it creates the owner account
  and pairs that device.
- **Invites:** owners/admins create invitations (single-use code or link, expiring, carrying the roles to grant).
  Redeeming creates the member's account on that daemon and pairs their device.
- **Device credential:** each paired client device holds a long-lived, rotating **refresh token** bound to the device
  record, stored in the OS keychain by the client's main process.
- **Access tokens:** short-lived (≈10 minutes), obtained with the refresh token; refresh tokens rotate on use, and reuse
  of an old refresh token revokes the device (theft detection). An old token counts as used once the client uses either
  half of the pair it got for it, not when the engine answers: an answer lost on the way (a phone changing networks, a
  tunnel restarting, an app killed before saving it) may be asked for again, and the lost pair stops working. Until
  then a stolen copy of the old token works too, once: using what it got marks the old token, so the owner's next try
  with it revokes the device. *(Changed 31 Dec 2026.)*
- **WebSockets** authenticate with a single-use, short-lived ticket obtained over the authenticated HTTP API — never a
  token in the URL.
- **Optional second factor:** TOTP for owners/admins on remote daemons (recommended, not forced in V1).
- **Revocation:** devices and users can be revoked instantly; all their sessions and streams are closed.

## Consequences

- No password database to leak; possession of a paired device is the credential.
- Lost device = revoke from another device. On the engine's own computer, the owner signs in again over the local pipe when the app loses its token (ADR-0039).

## Alternatives considered

- **Username/password** — weak in practice; we can add passwords later as an extra factor.
- **External IdP (OIDC)** — needs a central service (ADR-0004). Can be added later as an identity provider.
