# App tabs: interface review

A cross-discipline review of an app's tabs in the desktop client, run with the `better-interface`
skill (jakubkrehel/skills) and its domain skills, plus Emil Kowalski's animation standards for
motion. It is the evidence behind [the rules](guidelines.md) for rebuilding the tabs; nothing in
the app was changed.

## Scope and coverage

- **Scope:** everything under an app's page:
  - the header;
  - the section tabs: Overview, Console, Code, Git, Tunnel, Deployments;
  - the app settings dialog;
  - their empty, loading, error, stopped and narrow states.
- **Stack:** React 19, TanStack Router, Tailwind v4, Base UI, CodeMirror 6, with the tokens in
  `styles/theme.css`.
- **Window:** 1280×800 by default and 860×560 at the smallest, so **430×280 CSS px at 200%
  zoom**. That was the narrow size checked.
- **The project's own interface docs:**
  - ADR-0035 (design tokens);
  - ADR-0046 (motion);
  - `docs/architecture/04-client.md`;
  - `docs/architecture/15-onboarding-ux.md`.

  There is no CONTRIBUTING, AGENTS or CLAUDE file.

- **Boundary:** the add-app wizard, Settings, the sidebar and Home were left out, except where the
  sidebar takes width from the tabs.

| Domain        | Evidence inspected                                                                                                                                   | Result                                                                               |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Accessibility | All tab sources; a Tab-key walk through every tab, reading each stop's computed focus style; live regions, roles, icon-button names (12 of 12 named) | 6 findings                                                                           |
| Layout        | Every tab at 1280×800 and at 430×280 CSS px; overflow measured per element; page frames compared across tabs                                         | 4 findings                                                                           |
| Writing       | Every visible string in the tabs and the settings dialog; terms, button labels, errors, empty states, time formatting                                | 3 findings                                                                           |
| Typography    | Text sizes and faces in use (10 px to 30 px); numerals at runtime in light and dark; truncation (23 without a way back)                              | 2 findings                                                                           |
| Colors        | —                                                                                                                                                    | **Not reviewed**: `better-colors` isn't installed. Contrast pairs weren't measured.  |
| UI polish     | —                                                                                                                                                    | **Not reviewed**: `better-ui` isn't installed.                                       |
| Motion        | Each tab, against Emil Kowalski's standards (`review-animations`, `improve-animations`) in place of the missing `better-motion`                      | Clear: tab switches, log lines and counters don't animate. ADR-0046 covers the rest. |

## Findings

15 findings, at the cap. One more (the Tunnel switch's name) is under **Not verified**.

| #   | Severity | Domain        | Location                                                                                                                                | Before                                                                                                                                                                                                                              | After                                                                                                                                                                                         | Why                                                                                        |
| --- | -------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 1   | HIGH     | Accessibility | `features/projects/project/project-layout.tsx:102`                                                                                      | Section tabs: `outline-none … focus-visible:text-foreground`. Focus only darkens the text, and the active tab, already dark, shows nothing (walk: `NONE a "Overview"` … `NONE a "Deployments"`)                                     | `focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset rounded-md`, and `aria-current="page"` on the active tab                                                               | 2.4.7: keyboard users can't see where they are in the one control every tab shares         |
| 2   | HIGH     | Accessibility | `…/code/code-tab.tsx:457`, `…/code/file-tree.tsx:150`                                                                                   | Editor tabs: `className="max-w-48 truncate outline-none"`; tree rows `role="treeitem"` buttons with no focus style; every row is its own Tab stop and arrow keys do nothing                                                         | The same ring as #1 on both; the tree uses one Tab stop with roving `tabIndex` and the APG tree keys (↑↓ move, → opens, ← closes, Home/End)                                                   | 2.4.7, plus 2.1.1 in practice: in a big folder, reaching the editor takes one Tab per file |
| 3   | HIGH     | Layout        | `features/shell/app-shell.tsx:72`, `…/project/project-layout.tsx:124,153`                                                               | At 430×280 CSS px the 248 px sidebar stays, leaving the app 182 px. Restart and Settings end at x=499 and 539 (off screen); the title truncates to "h"; the tab bar clips at "Cor"                                                  | Below a 640 px content width the sidebar becomes an overlay. The header wraps; its actions fold into the primary one plus a "More" menu; the title wraps instead of truncating                | 1.4.10 / 1.4.4: controls unreachable at 200% zoom of the smallest window                   |
| 4   | HIGH     | Layout        | `…/project/deployment-list.tsx:67`                                                                                                      | `<span className="truncate …">{TRIGGER[…]}{d.error && ` — ${d.error}`}</span>`: the error is cut to one line with no title and no detail view                                                                                       | A row opens the deployment (its output and the full error); in the list the error shows `line-clamp-2` with "Show full error"                                                                 | The text people need most on this tab can't be read                                        |
| 5   | HIGH     | Accessibility | `…/project/console-tab.tsx:25`, `…/project/overview-tab.tsx:259`                                                                        | `stderr: "text-red-400"`: error output differs from normal output only by colour                                                                                                                                                    | A leading marker in the gutter (a `!` glyph or a bar) plus `<span class="sr-only">error output:</span>` on stderr lines                                                                       | 1.4.1: meaning carried by colour alone                                                     |
| 6   | HIGH     | Writing       | `…/project/tunnel-tab.tsx:88,151`                                                                                                       | `failed: { label: "Having trouble" }`, `tunnel.error ?? "cloudflared stopped."`                                                                                                                                                     | "Couldn't reach Cloudflare" plus the reason plus a **Try again** button and a link to the cloudflared output                                                                                  | An error that names no way to recover                                                      |
| 7   | HIGH     | Typography    | `…/project/overview-tab.tsx:208`                                                                                                        | `"font-heading text-3xl leading-none tabular-nums"`: Instrument Serif for live numbers. At runtime "1m 26s" reads "lm 26s" and "111 MB" reads "lll MB"                                                                              | `font-sans text-2xl font-medium tabular-nums` (Geist has distinct, tabular figures); keep the serif for names and headings                                                                    | Misleads: digits read as letters in the values the tab exists to show                      |
| 8   | MEDIUM   | Writing       | `…/project/overview-tab.tsx:117-190` (`Usage`)                                                                                          | Right after **Stop** the tiles still show the last run: "Up for 11s", "Main process 1807649" beside a "Stopped" badge (walkthrough `07-stopped.png`); about 6 s later they turn to "—". "Up for" only changes when stats are polled | Tiles take the service status first: stopped means "—" and "Not running" at once. "Up for" ticks every second from `startedAt`                                                                | The page contradicts itself for a few seconds after every stop                             |
| 9   | MEDIUM   | Writing       | `…/project/console-tab.tsx:126-135`, `…/project/tunnel-tab.tsx:174`, header `ServiceActions`                                            | Three buttons all labelled **Stop**: the app (header), a console command and the tunnel, two of them on screen at once. An icon button named `aria-label="Clear"` with the tooltip "Clear finished commands"                        | **Stop app**, **Stop command**, **Stop tunnel** wherever more than one could be on screen; `aria-label="Clear finished commands"`                                                             | Verb plus object; the same label on different objects invites stopping the wrong thing     |
| 10  | MEDIUM   | Layout        | `…/project/deployment-list.tsx:55`                                                                                                      | `compact ? "py-1.5" : "py-2.5 hover:bg-accent/50"` on an `<li>` that does nothing                                                                                                                                                   | Either the row is a link to the deployment (with a chevron and a focus ring) or it gets no hover                                                                                              | Controls stay distinct from content: a hover promises a click that never comes             |
| 11  | MEDIUM   | Layout        | `overview-tab.tsx`, `tunnel-tab.tsx:61` (`max-w-3xl`), `deployments-tab.tsx:19-20`, `console-tab.tsx:49`, `git-tab.tsx`                 | Six tabs, five page frames: full width with padding, a 3xl column, one panel over an empty page, a full-bleed terminal, and a split pane                                                                                            | Two frames: **document** (Overview, Tunnel, Deployments: one column, `max-w-5xl`, `px-6 py-6`, 32/16 px rhythm) and **workspace** (Console, Code, Git: full-bleed panes with one toolbar row) | Shared edges and rhythm. Each tab currently has to be learned separately                   |
| 12  | MEDIUM   | Writing       | `…/project/deployment-list.tsx:19-24`                                                                                                   | `"just now"`, `` `${…} min ago` ``, `` `${…} h ago` ``, `toLocaleDateString()`, while Git history says "this minute" through `Intl`                                                                                                 | One helper on `Intl.RelativeTimeFormat` / `Intl.DateTimeFormat`, used by every tab                                                                                                            | One idea named two ways; strings that can't be translated                                  |
| 13  | MEDIUM   | Accessibility | `…/project/tunnel-tab.tsx:136-140`                                                                                                      | Copy address: the icon swaps to a check for 1.5 s; nothing is announced                                                                                                                                                             | A stable `role="status"` region that reads "Address copied"; keep the icon swap                                                                                                               | 4.1.3: the result of an action isn't available to screen-reader users                      |
| 14  | LOW      | Typography    | `git/diff-view.tsx:42`, `git/changes-panel.tsx:384,390`, `git/history-panel.tsx:53`, `code/code-tab.tsx:249`, `git/git-toolbar.tsx:264` | `text-[10px]`, `text-[11px]` for counts, badges and section labels                                                                                                                                                                  | The scale's floor: `text-xs` (12 px)                                                                                                                                                          | Size floors: below 12 px is hard to read and outside the scale                             |
| 15  | LOW      | Accessibility | `…/project/console-tab.tsx:183-184`                                                                                                     | `role="log" aria-live="polite"` on the app's whole output                                                                                                                                                                           | `role="log"` without an explicit `aria-live`, and a separate status region for state changes ("Command exited with code 1")                                                                   | A screen reader queues every printed line; state changes get lost in it                    |

## Verification

**Checks that ran:**

- **Typecheck, lint and format** for the client: they pass on this branch, whose only changes
  are docs and examples.
- **Rendered, at 1280×800 and at 430×280 CSS px.** The app was driven over DevTools by a scratch
  copy of `scripts/walkthroughs/full.mjs`, not kept in the repo:
  - each tab was captured at both sizes;
  - every element ending past the viewport was measured (finding 3);
  - each tab was walked with Tab, reading every stop's computed `outline` and `box-shadow`
    (findings 1 and 2; the 12 icon buttons all have names);
  - Overview and Git were captured in dark mode;
  - Overview was captured just after **Stop** and again 6 s later (finding 8).
- **Strings:** every visible string was extracted from the tab sources and checked against the
  terms list in the guidelines.
- **Motion:** checked against Emil Kowalski's standards. Tab switches are instant (tens of times
  a day), log lines and counters don't animate, and status pulses are opacity only.

**Not verified:**

- Contrast ratios (no `better-colors`).
- Screen-reader output. Names were read from the DOM, not from an accessibility tree.
- **The Tunnel tab's "Start with the engine" switch.** Base UI's switch is a `span`, and a
  wrapping `<label>` doesn't name a span. Whether it's announced depends on Base UI's hidden
  input. Check it in the accessibility tree.
- RTL: the client isn't localized, but 20 logical properties and 2 physical ones are already in
  the tabs.

## Verdict

`Block`: seven HIGH findings remain, so the rebuild has to start from the rules that answer
them. Colors and UI polish are **Not reviewed** (`better-colors` and `better-ui` aren't
installed). Motion was reviewed with Emil Kowalski's standards in place of `better-motion`.
