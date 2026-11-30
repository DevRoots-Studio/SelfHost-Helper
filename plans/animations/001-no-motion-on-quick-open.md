# 001 — Open and close quick-open instantly

- **Status**: TODO
- **Commit**: 439e9a2
- **Severity**: HIGH
- **Category**: Purpose & frequency
- **Estimated scope**: 1 file, ~20 lines

## Problem

Quick-open (Ctrl/⌘+P in the Code tab) is a keyboard-driven palette opened many times an
hour. It reuses the dialog popup classes, so it zooms and fades in and out over 200ms:

```ts
// apps/client-ui/src/components/ui/dialog.tsx — current
const backdrop =
  "… transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0";
const popup =
  "… transition-[scale,opacity] duration-200 ease-drawer data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 app-no-drag";
// CommandDialog: className={cn(popup, "top-[14vh] …")}
```

Every press pays 200ms before typing feels connected to the palette. Command palettes
(Raycast, VS Code) open with no animation.

## Target

`CommandDialog` uses the same layout classes with **no** transition on the popup or the
backdrop. `Dialog`, `Modal` and `ConfirmDialog` keep theirs.

## Steps

1. Split `backdrop` into `backdropBase` (layout, colour, blur) and `backdropMotion`
   (`transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0`);
   `backdrop = cn(backdropBase, backdropMotion)`.
2. Split `popup` the same way: `popupBase` (everything but motion) and `popupMotion`
   (see plan 006 for its exact values); `popup = cn(popupBase, popupMotion)`.
3. In `CommandDialog`, use `backdropBase` and `popupBase`.

## Boundaries

- Only `components/ui/dialog.tsx`. No markup changes.

## Verification

- **Mechanical**: `pnpm --filter @selfhost/client-ui exec tsc --noEmit` passes.
- **Feel check**: in the Code tab press Ctrl+P, Esc, Ctrl+P quickly: the palette is there
  the same frame, and closes the same frame. Other dialogs still fade and zoom.
- **Done when**: `CommandDialog` renders no `transition-*` or `data-*-style` classes.
