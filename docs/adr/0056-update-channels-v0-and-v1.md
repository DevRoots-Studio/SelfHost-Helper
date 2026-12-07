# ADR-0056: v0 and V1 share the GitHub releases, on separate update channels

- **Status:** Accepted (refines ADR-0017)
- **Date:** 2026-12-07
- **Deciders:** Dead Signal

## Context

v0 and V1 both update from this repository's GitHub releases. electron-updater's GitHub provider
reads the release marked **Latest**, then that release's channel file: `latest.yml`,
`latest-mac.yml` or `latest-linux.yml` for the default channel.

V1's release workflow published `latest*.yml` too. Once a V1 release became Latest, every v0
install would have been offered V1 as an ordinary update: no backup, no explanation, no way to
stay on v0. ADR-0017 promises the opposite: V1 is opt-in, through a bridge release.

## Decision

1. **V1 publishes on the `v1` channel.** `electron-builder.yml` sets `publish.channel: v1`, so
   V1's update files are `v1.yml`, `v1-mac.yml` and `v1-linux.yml`, and installed apps record
   the channel in `app-update.yml`. V1 never reads `latest*.yml`. The code doesn't set
   `autoUpdater.channel`, which would also allow downgrades.
2. **Every V1 release carries v0's newest release for v0's updater.** The release workflow copies
   the installers and `latest*.yml` of the newest `v0.*` release into the V1 release it drafts.
   v0 installs still find a Latest release with `latest*.yml`, and it offers them v0's newest
   version: the bridge release, then v0 maintenance releases.
3. **The bridge release (v0.41, ADR-0017) asks.** It reads `v1.yml` from the Latest release
   (`releases/latest/download/v1.yml`, so it doesn't use the GitHub API's rate limit). When V1 is
   there, it backs up v0's data and offers **Upgrade** or **Stay on v0**. Upgrade switches its
   updater to the `v1` channel and installs V1 over v0 (same `appId`, ADR-0017). Stay keeps it on
   `latest`, which keeps offering v0 releases only.
4. v0 maintenance releases are published as before (tag `v0.x.y`, `latest*.yml`), but **not
   marked Latest** once V1 exists (`gh release create --latest=false`). The next V1 release
   copies them in.

## Consequences

- v0 installs older than the bridge are offered the bridge first, as a normal v0 update.
- A v0 fix reaches v0 users with the next V1 release, or by re-running the copy step on the
  current one (`release.yml`'s workflow dispatch).
- Pre-releases are left for later: they'd need their own channel files (`v1-beta.yml`).
- Nothing changes for v0's macOS users: v0 never shipped macOS builds.
