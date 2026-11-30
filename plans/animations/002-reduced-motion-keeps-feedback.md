# 002 — Reduced motion drops movement, not feedback

- **Status**: TODO
- **Commit**: 439e9a2
- **Severity**: HIGH
- **Category**: Accessibility
- **Estimated scope**: 3 files, ~25 lines

## Problem

```css
/* apps/client-ui/src/styles/theme.css — current */
@media (prefers-reduced-motion: reduce) {
  *,
  ::after,
  ::before {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

With reduced motion on, every `animate-spin` loader freezes mid-turn and the
"deploying" status dot stops pulsing, so the app looks hung while it works. Every fade is
gone too. Reduced motion means fewer and gentler animations, not none.

## Target

```css
@media (prefers-reduced-motion: reduce) {
  /* Popups and dialogs still fade; they just don't zoom. */
  [data-starting-style],
  [data-ending-style] {
    scale: 1 !important;
  }
}
```

- Spinners and pulses keep running (they convey state; they don't move things across the screen).
- The sidebar slide becomes instant: `motion-reduce:transition-none` on the `<aside>` in
  `features/shell/app-shell.tsx`.
- The settings search "scroll to setting" uses `behavior: "auto"` when
  `matchMedia("(prefers-reduced-motion: reduce)").matches`
  (`features/settings/settings-dialog.tsx`, the `scrollIntoView` call).
- New movement added by plans 004/005 must carry its own reduced-motion branch.

## Boundaries

- Don't remove opacity or colour transitions anywhere.
- Don't touch translate on dialogs: they're centred with `translate`.

## Verification

- **Mechanical**: typecheck passes.
- **Feel check**: DevTools → Rendering → emulate `prefers-reduced-motion: reduce`. A menu
  fades without zooming; a deploying app's spinner turns; the sidebar toggles instantly.
- **Done when**: the old `0.01ms` rule is gone and the checks above hold.
