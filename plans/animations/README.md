# Animation plans

From an audit of `apps/client-ui` at 439e9a2, against Emil Kowalski's animation guidelines
(the `improve-animations` skill). The client is a crisp tool (Tailwind v4, Base UI, no
motion library), so motion stays short and quiet.

| #   | Plan                                                                                  | Severity | Status |
| --- | ------------------------------------------------------------------------------------- | -------- | ------ |
| 001 | [Open and close quick-open instantly](001-no-motion-on-quick-open.md)                 | HIGH     | DONE   |
| 002 | [Reduced motion drops movement, not feedback](002-reduced-motion-keeps-feedback.md)   | HIGH     | DONE   |
| 003 | [Strong ease-out for popovers and tooltips; quicker exits](003-popover-easing.md)     | MEDIUM   | DONE   |
| 004 | [Sidebar: instant from the keyboard, animated from the button](004-sidebar-toggle.md) | MEDIUM   | DONE   |
| 005 | [Add-app wizard: step entrance and settling checkmarks](005-add-app-wizard-motion.md) | LOW      | DONE   |
| 006 | [Button press, dialog exit and chevron timing](006-press-and-exit-timing.md)          | LOW      | DONE   |

**Order:** 003 first (it adds the `--ease-out`/`--ease-in-out` tokens the others use), then
001 and 006 (both edit `dialog.tsx`), then 002, 004, 005.

Already right and left alone: Base UI's `--transform-origin` on popovers, `scale-98` (not
`scale(0)`) entrances, instant tooltips after the first (`data-instant`), the dialog's
centred origin, hover colour transitions, and the 1.6s highlight flash in Settings search
(a deliberate, rare "here it is" cue).
