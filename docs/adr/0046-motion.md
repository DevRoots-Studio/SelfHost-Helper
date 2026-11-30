# ADR-0046: Motion is short, purposeful and comes from shared curves

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The desktop client animated its popups, dialogs and sidebar, but without a shared rule:

- Menus and tooltips used Tailwind's default curve.
- Quick-open, a palette opened from the keyboard many times an hour, zoomed in and out.
- The sidebar slid on Ctrl/⌘+B.
- The reduced-motion setting set every animation to 0.01ms. That froze the spinners and the
  "deploying" pulse, so the app looked hung while it worked.

The animation audit in `plans/animations` (made with the `improve-animations` skill, after Emil
Kowalski's guidelines) lists each case.

## Decision

- **Curves are tokens** in `styles/theme.css`, and Tailwind's `ease-out` / `ease-in-out` use them:
  - `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)` for anything entering or leaving;
  - `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1)` for things moving on screen;
  - `--ease-drawer: cubic-bezier(0.32, 0.72, 0, 1)` for dialogs and panels.

  Transitions that set no curve are hovers and colour changes, so they get plain `ease`.
- **Durations:**
  - Press feedback: 160ms.
  - Tooltips: 125ms.
  - Menus and selects: 150ms in, 100ms out.
  - Dialogs: 200ms in, 150ms out.
  - Wizard steps: 220ms.

  Popups scale from their trigger (Base UI's `--transform-origin`), from 0.98, never from 0.
  Dialogs scale from their centre.
- **No animation for what the keyboard does over and over:**
  - Quick-open opens and closes at once.
  - Ctrl/⌘+B shows and hides the sidebar at once; the header button still slides it, to show
    where it went.
  - Menus opened from the keyboard stay instant (Base UI's `data-instant`).
- **Reduced motion means gentler, not none:**
  - Popups and dialogs fade without zooming.
  - The sidebar and wizard steps don't move (the steps only fade).
  - Settings search scrolls without smoothing.
  - Spinners and status pulses keep going, because they say something is working.
- **Rare moments may do a little more:**
  - The add-app wizard brings each step in from the side it came from.
  - The launch checklist's checkmarks settle in from 0.9.

## Consequences

- New motion takes its curve from the tokens and fits the durations above.
- The walkthrough (`full.mjs`, section 6m) checks these rules and records the wizard and a
  menu at a tenth of the speed (`06m-motion-slow.gif`), so a change in feel shows up in review.
- The sidebar's button path still animates `margin`, which reflows the main area each frame. The
  main area has to resize anyway, and the button is used rarely enough for this to be
  acceptable.
