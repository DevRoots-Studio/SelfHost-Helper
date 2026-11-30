# 004 — Sidebar: instant from the keyboard, animated from the button

- **Status**: TODO
- **Commit**: 439e9a2
- **Severity**: MEDIUM
- **Category**: Purpose & frequency, Performance
- **Estimated scope**: 1 file, ~15 lines

## Problem

```tsx
// apps/client-ui/src/features/shell/app-shell.tsx — current
("flex w-(--sidebar-width) … transition-[margin] duration-200 ease-drawer",
  !open && "-ml-(--sidebar-width)");
```

Ctrl/⌘+B is a keyboard shortcut people press repeatedly; it waits 200ms each time. The
animation runs on `margin`, so the whole main area (code editor, charts) reflows every frame.

## Target

- From the keyboard: no transition (`data-instant` on the aside, `data-instant:transition-none`).
- From the button: keep `200ms ease-drawer`; it explains where the sidebar went. The
  margin animation is kept for this case: the content must reflow anyway, and a
  translate-only version would leave the main area jumping at the end.
- `motion-reduce:transition-none` (plan 002).

## Steps

1. `const [instant, setInstant] = useState(false)` in `AppShell`.
2. Keyboard handler: `setInstant(true); toggleSidebar();`.
3. Button: `onClick={() => { setInstant(false); toggleSidebar(); }}`.
4. `<aside data-instant={instant || undefined} className={cn(…, "data-instant:transition-none motion-reduce:transition-none")}>`.

## Verification

- **Feel check**: Ctrl+B hides/shows with no slide; the header button slides in 200ms.
