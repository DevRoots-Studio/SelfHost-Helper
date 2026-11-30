# 16 — v0 feature parity

Every v0 feature must exist in V1 (ADR-0002). This table maps each one to its new home. Edge-case fixes worth carrying
over are listed under "Don't lose".

| v0 feature | v0 location | V1 home | Notes |
|---|---|---|---|
| Categories + sidebar, drag-and-drop ordering | `Sidebar.jsx`, `database.js` | daemon `projects` (categories, order) + client sidebar | Order persisted on daemon |
| Project create/edit (script suggestions, dependency install) | `AddProjectDialog.jsx`, `ProjectSettingsDialog.jsx` | detection pipeline + service settings | Script suggestions become detector plans |
| Start/stop/restart, autostart, clear logs before start | `projectsManager.js` | `services` + `deployments` + drivers | |
| Process tree, PID tracking, zombie detection, takeover | `processTree.js`, `job.cpp` | native driver + supervisor | Supervisor replaces takeover heuristics |
| Windows Job Objects | `electron/job` | `packages/native` | Prebuilt per arch |
| Log viewer, stdin, log batching, purge history | `LogViewer.jsx`, `projectsManager.js` | observability logs + stream gateway + terminal | Batching generalized with backpressure |
| Resource monitoring + history graphs | `statsService.js`, `ResourcesTab.jsx` | observability metrics (tiered) | Completes v0's "in progress" history item |
| Overview cockpit: draggable tiles (metrics, mini console, quick tunnel, file preview, process IDs) | `OverviewView.jsx`, `overview/*` | client project overview + per-user UI state | Layout stored per user on daemon |
| Monaco editor, editor state per project | `EditorView.jsx`, `MonacoEditor.jsx` | client `/code` + daemon `files` + `ui-state` | |
| LSP | `lspBridge.js` | daemon `editor` (LSP over WS) | Language servers run on the daemon host |
| File tree, create/rename/delete, watcher, ignore patterns | `FileTree.jsx`, `filesWatcher.js`, `ignorePatterns.js` | daemon `files` | Path validation hardened |
| Ripgrep search (case, whole word, globs) | `searchService.js`, `SearchPanel.jsx` | daemon `search` | Managed ripgrep |
| Git: status, diff, stage, commit, push, pull, branches, checkout, clone, init, remotes | `gitService.js`, `GitPanel.jsx` | daemon `git` (workbench) + Git tab (ADR-0042) | Conflict handling added (v0 TODO). Done |
| Cloudflare tunnels (quick, token/named, autostart, tunnel logs) | `tunnelManager.js`, `TunnelView.jsx` | `network` + cloudflare provider | Tunnel tokens in daemon secrets |
| Managed runtimes (Node, Python versions) | `runtimeService.js`, `RuntimesSection.jsx` | daemon `runtimes` | Extended to Java, .NET, Go, … |
| Secret storage | `secretStore.js` | daemon `core/secrets` + client keychain | |
| Settings: general, data, backup/restore, updates, about | `pages/settings/*` | client settings + workspace settings | Split: client vs daemon concerns |
| Config backup/restore, legacy SQLite restore | `configBackupService.js`, `database.js` | daemon `backups` + importer | |
| Custom project icons, media protocol allowlist | `main.js`, `mediaAllowlist.js` | daemon blobs + client `app://` | Icons served via API, no file-path protocol |
| Tray with live controls | `tray/tray.js` | client main tray (multi-daemon) | |
| Start minimized / auto-launch | `auto-launch`, settings | client settings + daemon agent | Apps no longer depend on the client running |
| Frameless window, title bar, animations | `TitleBar.jsx`, Framer Motion | client shell + `packages/ui` | |
| Auto-update | `updateService.js` | client updater + daemon updates | macOS custom flow (ADR-0018) |
| Toast notifications | react-toastify | client notifications + daemon `notifications` | Plus external channels |
| Logger | `logger.js` | daemon + client structured logging (pino) | |

## v0 roadmap items picked up by V1

Docker support → Docker driver · backup & rollback → backups + deployment history · tasks & schedules → scheduler ·
plugin system / shell hooks → plugin seams + scheduled custom commands · diagnostics panel → toolchain + daemon
health page · cloud integration prep (internal API layer, WebSocket events, auth hooks, telemetry hooks) → the V1
architecture itself.

## Don't lose (hard-won v0 fixes)

- Filesystem IPC path validation (`fix/filesystem-ipc-boundaries`).
- Media protocol restrictions (`fix/restrict-media-protocol-main`).
- External URL validation before `shell.openExternal`.
- Log batching to keep the UI responsive under chatty processes.
- Clearing PIDs on shutdown / verifying PID identity before adopting.
- Dev-server retry/fallback page pattern (for client dev mode).
