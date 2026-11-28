# 06 — Security

## Assets

1. **Host machine** — the daemon can run arbitrary commands (that is its job). Compromise of the daemon API = code
   execution on the host.
2. **User apps and their data**, env vars and secrets (DB passwords, API keys, tunnel tokens).
3. **Credentials**: device refresh tokens, Git/GitHub tokens, Cloudflare tokens.
4. **Integrity of releases** (unsigned — ADR-0018).

## Threat model (summary)

| Threat | Mitigation |
|---|---|
| Unauthenticated network access to a daemon | No TCP listener by default; remote mode requires TLS + paired devices only (ADR-0008, 0010) |
| MITM on remote connections | TLS 1.3; ACME certs or pinned self-signed fingerprints |
| Stolen client device | Per-device revocation; refresh-token rotation with reuse detection; optional TOTP for admins |
| Malicious or compromised team member | Least-privilege bits; dangerous capabilities split out; audit log; owner can revoke instantly |
| Other local OS users talking to the local daemon | Pipe/socket ACL restricted to the owning user (agent mode) or a dedicated group (service mode) |
| Renderer XSS → token theft | Tokens only in Electron main; sandboxed renderer; strict CSP |
| Path traversal via file APIs | Every path resolved and checked against the project root (realpath, symlink-aware), as v0's hardened IPC did |
| Command injection via tool wrappers | `spawn` with argument arrays only; never shell-interpolate user input; plan commands are executed as the user intended but are visible/confirmable |
| Secrets at rest | AES-256-GCM with a per-daemon key, never in the database. The key comes from `SELFHOST_SECRET_KEY` (servers), else the OS keychain (one entry per data dir; an old key file is moved in and deleted only once read back), else an owner-only `<dataDir>/secret.key` where there is no keychain |
| Secrets in logs/telemetry | Secret values masked in logs streamed to clients; telemetry catalogue forbids user content (ADR-0016) |
| Supply chain | Lockfile, Renovate with review, CodeQL, `pnpm audit`, SBOM + provenance on releases |
| Tampered downloads of managed tools/runtimes | Download only from official sources over HTTPS; verify published checksums/signatures |

## Permissions as a security boundary

Bits that are effectively "code execution on the host" are separate and **not** included in the default Developer
role: `TERMINAL_OPEN`, `SERVICE_EDIT_COMMANDS`, `FILES_WRITE`, `RUNTIMES_MANAGE`, `TOOLS_MANAGE`. The UI labels them
as dangerous when granting.

## Remote-access checklist (shown when enabling)

1. TLS mode chosen (domain/ACME or pinned self-signed).
2. Listen address chosen (all interfaces, tailnet only, loopback for Cloudflare Tunnel).
3. Owner has TOTP enabled (recommended).
4. Rate limits on.
5. Show currently paired devices.

## Audit log

Every mutating procedure, every auth event (pair, refresh-reuse, revoke, failed attempts) and every terminal session
start/stop is an audit event. Audit events are append-only through the API.
