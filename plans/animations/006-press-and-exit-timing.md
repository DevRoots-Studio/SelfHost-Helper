# 006 — Button press, dialog exit and chevron timing on the shared curves

- **Status**: TODO
- **Commit**: 439e9a2
- **Severity**: LOW
- **Category**: Easing & duration, Cohesion & tokens
- **Estimated scope**: 4 files, ~6 lines

## Problem

- `components/ui/button.tsx`: `transition-[box-shadow,scale,background-color,color]` with no
  duration/easing → 150ms default curve for the `active:scale-[0.97]` press.
- `components/ui/dialog.tsx` popup: `duration-200 ease-drawer` both ways; the exit should be
  shorter than the entrance (the system's response snaps).
- Chevrons (`features/projects/project/code/file-tree.tsx`, `features/shell/sidebar-apps.tsx`):
  `transition-transform` on the default curve.

## Target

- Button: `[transition:box-shadow_150ms_ease,background-color_150ms_ease,color_150ms_ease,scale_160ms_var(--ease-out)]`.
- Dialog popup motion: `transition-[scale,opacity] duration-200 ease-drawer data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-150 data-ending-style:ease-out`.
- Chevrons: `transition-transform duration-150 ease-out`.

## Verification

- **Feel check**: press-and-hold a button: it dips to 0.97 quickly and returns. Close a
  dialog: noticeably quicker than it opened.
