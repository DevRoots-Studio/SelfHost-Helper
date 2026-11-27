# ADR-0018: Ship without code-signing certificates

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Windows Authenticode certificates and an Apple Developer account cost money annually. v0 already ships unsigned on
Windows.

## Decision

Ship unsigned, and design around the consequences:

- **Windows:** SmartScreen "Windows protected your PC" on first install → *More info → Run anyway*. The installer docs
  show this with screenshots. `electron-updater` auto-update works unsigned.
- **macOS:** apps are **ad-hoc signed** (so Gatekeeper reports "unidentified developer" rather than "damaged").
  First launch requires *System Settings → Privacy & Security → Open Anyway*, documented with screenshots.
  Squirrel.Mac auto-update requires a signed app, so the macOS client uses a **custom update flow**: check GitHub
  Releases, download the `.dmg`, guide the user through replacing the app. A Homebrew cask is offered as an alternative.
- **Linux:** AppImage/deb/rpm work unsigned; release checksums are published.
- **Daemon on servers:** Docker image and binaries are not affected by OS signing. Releases publish SHA-256 checksums,
  SBOMs and GitHub build-provenance attestations so integrity can still be verified.

## Consequences

- Extra friction for first-time users on Windows and macOS, mitigated by docs and in-app guidance.
- Revisit if adoption is hurt (e.g. Azure Trusted Signing for Windows is low cost).
