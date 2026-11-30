# 003 — Strong ease-out for popovers and tooltips; quicker exits

- **Status**: TODO
- **Commit**: 439e9a2
- **Severity**: MEDIUM
- **Category**: Easing & duration
- **Estimated scope**: 4 files, ~10 lines

## Problem

Menus, selects, context menus (`popupSurface` in `components/ui/menu.tsx`), the tooltip
(`components/ui/tooltip.tsx`) and the colour popover (`components/ui/color-field.tsx`)
set a duration but no easing, so they use Tailwind's default `cubic-bezier(0.4, 0, 0.2, 1)`,
which is too gentle to feel responsive. Their exit is as long as their entrance.

```ts
// menu.tsx — current
"origin-(--transform-origin) … transition-[scale,opacity] duration-150 data-starting-style:scale-98 …";
```

## Target

- Tokens in `styles/theme.css` `@theme`, next to the existing `--ease-drawer`:
  ```css
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1);
  ```
  (Tailwind v4 then makes `ease-out` / `ease-in-out` utilities use these.)
- `popupSurface` and the colour popover: `duration-150 ease-out data-ending-style:duration-100`.
- Tooltip: `duration-125 ease-out` (keeps `data-instant:duration-0`).
- Origins stay `origin-(--transform-origin)` (Base UI's trigger-relative origin; already correct).

## Verification

- **Feel check**: open a menu at 10% playback: it's mostly there in the first third, from
  its trigger; closing is quicker than opening. Hovering along the toolbar shows the first
  tooltip with motion and the rest instantly (unchanged).
