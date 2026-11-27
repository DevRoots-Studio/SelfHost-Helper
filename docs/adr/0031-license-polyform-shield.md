# ADR-0031: License V1 under PolyForm Shield 1.0.0

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The goal: anyone may use and modify SelfHost Helper — including businesses and freelancers hosting their own or their
clients' apps — but nobody may take it and offer a **competing** product or paid service built on it. v0 is ISC, which
allows that.

## Decision

- V1 is licensed under **PolyForm Shield 1.0.0** (`LICENSE.md`), with the notice
  `Required Notice: Copyright DevRoots Studio (https://github.com/DevRoots-Studio)`.
- The `v0` branch stays ISC (already-released code cannot be relicensed retroactively).
- External contributions require a **Contributor License Agreement (CLA)** (e.g. via CLA Assistant on PRs), so DevRoots
  Studio keeps the right to relicense or offer commercial/cloud editions later.
- Third-party dependencies must have licenses compatible with distribution under Shield (MIT, Apache-2.0, BSD, ISC,
  MPL-2.0 …); a license check runs in CI.

## Consequences

- SelfHost Helper V1 is **source-available**, not "open source" by the OSI definition; README and website must say so
  accurately.
- Some package repositories (e.g. Debian main, Homebrew core) will not accept it; we distribute through our own
  channels (GitHub Releases, GHCR, our Homebrew tap).
- Competitors cannot rebrand and sell it; users and businesses can use it freely.

## Alternatives considered

- **PolyForm Noncommercial** — would forbid our own target users (small businesses, freelancers).
- **FSL** — similar protection, converts to open source after 2 years; not chosen.
- **AGPL** — allows commercial competitors as long as they publish changes.
