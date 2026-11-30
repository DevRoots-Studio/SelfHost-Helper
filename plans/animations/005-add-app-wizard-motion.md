# 005 — Add-app wizard: direction-aware step entrance and settling checkmarks

- **Status**: TODO
- **Commit**: 439e9a2
- **Severity**: LOW (missed opportunity)
- **Category**: Missed opportunities
- **Estimated scope**: 2 files, ~40 lines

## Problem

`features/projects/add-app/add-app-dialog.tsx` swaps step content (`{step === "folder" && …}`)
with no transition: Next and Back look identical, and the text jumps. On the launch step,
each phase's spinner is replaced by a checkmark in one frame; launching an app is a rare,
high-emotion moment that gets no acknowledgement.

## Target

- **Step entrance**, enter only (the old step unmounts at once, so nothing double-exposes):
  ```css
  /* styles/theme.css, inside @theme */
  --animate-step-in: step-in 220ms var(--ease-out) both;
  @keyframes step-in {
    from {
      opacity: 0;
      translate: var(--step-from, 12px) 0;
    }
  }
  ```
  A wrapper `<div key={step} className="flex min-h-0 flex-1 flex-col animate-step-in">`
  with `style={{ "--step-from": dir > 0 ? "12px" : "-12px" }}`: forward comes from the
  right, Back from the left. Reduced motion: `motion-reduce:[--step-from:0px]` (fade only).
  Keyframes are acceptable here: it runs once per mount and nothing reverses it mid-way.
- **Checkmarks** (the launch phases and the left-hand stepper): enter with
  `transition-[scale,opacity] duration-200 ease-out starting:scale-90 starting:opacity-0`
  (`@starting-style`; never from `scale(0)`).
- The stepper's connecting line: `transition-colors duration-200` so it fills as a step completes.

## Verification

- **Feel check**: Next slides the new step in from the right by 12px; Back from the left.
  During a launch, each phase's check settles in as the spinner moves on. With reduced
  motion the step only fades.
