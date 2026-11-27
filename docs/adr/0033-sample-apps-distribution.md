# ADR-0033: Sample apps live in the monorepo and ship as standalone archives

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

Sample apps (ADR-0021) must be tested with every change, but users must get **one sample on its own** — not clone the
whole SelfHost Helper repository.

## Decision

- Source lives in the monorepo under `/samples/<name>/`, each a self-contained project (own README, own lockfile, no
  imports from the rest of the repo).
- CI packages each sample as a **standalone archive** (`sample-<name>-<version>.zip`) with a checksum, published to
  GitHub Releases alongside the app, and listed in a small `samples.json` index.
- The daemon installs a sample by downloading and extracting its archive (checksum verified) into the workspace's sources
  directory — **no git required, no repository clone**.
- The current samples are also **bundled** inside the client/daemon release (they are small) so onboarding works offline;
  downloads are used for updates.
- Optional: the sample can be initialised as a fresh local git repository so the "change it and see it update" lesson can
  also teach commit/rollback.

## Consequences

- Samples are always tested against the code that ships with them.
- If samples grow large or need their own release cadence, they can move to a separate repository without changing the
  install mechanism (only the archive source changes).

## Alternatives considered

- **Separate samples repository** — independent, but samples can drift from the app version they're tested with.
- **Git sparse checkout of the monorepo** — needs git and is fragile for non-developers.
