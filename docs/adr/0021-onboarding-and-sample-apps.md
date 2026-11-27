# ADR-0021: Guided onboarding with optional sample apps

- **Status:** Accepted
- **Date:** 2026-11-27

## Context

The target audience is non-developers. Dropping them into an empty dashboard assumes they already know what
self-hosting is, what the app is for, and what a "project" is.

## Decision

- First run starts a **guided onboarding** that teaches *who* the app is for, *what* it does, and *when* to use it —
  before asking the user to do anything technical.
- Onboarding offers an **optional sample-apps track**: one-click install of example apps we maintain (e.g. a static site,
  a small Node web app, a Python API, a full-stack app with a database). The user runs one, opens it, **changes something
  and sees the change**, tries logs/restart/exposing it — then continues with their own app or skips.
- Sample apps live in a separate repository/folder of templates, versioned with the release, and double as
  **end-to-end test fixtures** for detectors and drivers.
- Onboarding is resumable, skippable, and replayable from Help.

## Consequences

- Sample apps must be kept working on all three drivers — they are part of CI.
- Onboarding content is product work, not just UI; it needs writing and illustration effort.
