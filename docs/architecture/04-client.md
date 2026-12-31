# 04 — Client

Electron shell + TanStack Start SPA (ADR-0003, ADR-0022).

## Process model

```mermaid
flowchart LR
    subgraph Renderer["Renderer (sandboxed)"]
        UI[TanStack Start SPA<br/>Router + Query]
        CS[client-sdk<br/>oRPC client]
        UI --> CS
    end
    subgraph Main["Main process"]
        BR[Connection broker]
        KC[Credential vault<br/>OS keychain / safeStorage]
        LD[Local daemon manager]
        UP[Updater]
        TR[Tray / notifications]
        BR --> KC
    end
    CS -- MessagePort per daemon --> BR
    BR -- pipe / socket --> LDN[(Local daemon)]
    BR -- HTTPS/WSS + pinned cert --> RD[(Remote daemons)]
```

### Why the main process owns connections

- **Secrets stay out of the renderer.** Refresh/access tokens live only in main; the renderer cannot leak them even with
  an XSS bug.
- **Transports the renderer can't use:** named pipes / Unix sockets, certificate pinning, custom TLS.
- **Many daemons at once:** one broker multiplexes N connections, reconnects with backoff, and keeps streams alive while
  windows are hidden (tray).

The renderer gets one `MessagePort` per daemon connection; `client-sdk` implements an oRPC link over that port, so UI
code calls `daemon.projects.list()` exactly as if it were HTTP.

### On a phone

The Android app (`apps/mobile`, ADR-0061) shows the same UI in a Capacitor shell. The same broker
(`client-sdk/broker-host`) runs in the page there, over a native HTTPS client that pins
certificates and a store sealed by the Android Keystore. It joins workspaces with an invite link
and has no engine of its own. Phone screens use the `touch:` and `phone:` variants
(`client-ui/src/styles/device.css`), which computers never turn on.

## Connections

```ts
interface DaemonConnection {
  id: string;
  label: string;                         // "Home PC", "Hetzner VPS"
  kind: "local" | "remote";
  endpoint: string;                      // pipe path or https URL
  certFingerprint?: string;              // pinned at pairing
  userId: string; deviceId: string;      // identity on that daemon
  // refresh token stored in keychain under the connection id
}
```

- The client can be connected to **several daemons simultaneously**. A switcher (sidebar top) selects the active one;
  an "All workspaces" home shows cross-daemon status (running/crashed counts, alerts).
- Each daemon gets its own family of state atoms (keyed by connection id, ADR-0035); switching is instant.
- Per-connection state: `connecting | connected | reconnecting | unauthorized | incompatible | unreachable`.
- **Compatibility handshake:** on connect, the daemon returns its version, API version range and capability flags; the
  client hides features the daemon doesn't support and warns when out of range.

## Adding a daemon

- **Local:** detected automatically through the local pipe; first connection redeems the owner setup code silently.
- **Remote (owner):** enter address → client shows the certificate fingerprint → user confirms it matches the one printed
  by `selfhost pair` on the server (or scans a QR) → redeem setup code.
- **Remote (member):** open an invite link / paste invite code → same pinning flow.

## Local daemon management

The main process installs/updates the bundled daemon and registers it in the chosen mode (ADR-0014); shows daemon
state in the tray; can start/stop/restart it; collects daemon logs for bug reports.

## UI structure (routes, initial)

```
/                         All workspaces (home)
/w/$daemon                Workspace dashboard (projects by category)
/w/$daemon/p/$project     Project overview (tile grid "cockpit")
   /services/$service     Service: logs, metrics, env, deployments, exposure, settings
   /code                  Editor (Monaco + file tree + search + git panel)
   /terminal              Terminals
   /resources             Resource history
   /network               Exposures / tunnels / domains
/w/$daemon/settings       Workspace settings: members, roles, devices, audit log, runtimes, tools, backups, telemetry
/settings                 Client settings: connections, appearance, updates, about
/onboarding               First-run guide (ADR-0021)
```

## Renderer security

`sandbox: true`, `contextIsolation: true`, no `nodeIntegration`, strict CSP (no remote scripts), `app://` protocol for
assets, navigation and `window.open` locked down (external links validated and opened in the system browser), preload
exposes only a typed, minimal API (ports, window controls, OS integrations).
