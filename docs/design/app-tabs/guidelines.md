# App tabs: rules for the rebuild

How an app's page and its tabs (Overview, Console, Code, Git, Tunnel, Deployments, and the app
settings dialog) are built from now on.

- **Sources:**
  - the [review](review.md): `better-interface` and its domain skills, from jakubkrehel/skills;
  - Emil Kowalski's animation standards;
  - the project's own ADR-0035 (tokens) and ADR-0046 (motion).
- **Examples:** each rule points at a standalone page in [`examples/`](examples/index.html).
  Those pages don't touch the app.
- **How rules are written:** in the client's own idiom (Tailwind v4 utilities and the semantic
  tokens in `styles/theme.css`, Base UI). Where a rule gives a number, use that number. Where it
  gives a reason, keep the reason when you change the number.

---

## 1. Frames

**F1. Two page frames, and every tab uses one of them.** _(review #11)_

| Frame         | Tabs                          | Shape                                                                                                                                              |
| ------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Document**  | Overview, Tunnel, Deployments | One scrolling column, `mx-auto w-full max-w-5xl px-6 py-6`. Sections are 32 px apart (`gap-8`); things inside a section are 16 px apart (`gap-4`). |
| **Workspace** | Console, Code, Git            | Fills the tab area, no outer padding. One toolbar row (`h-10 px-3`, a bottom border) and panes under it that scroll on their own.                  |

- A tab never invents a third frame.
- A short document tab doesn't stretch a lone panel over an empty page; the column just ends.

Example: [`page-frames.html`](examples/page-frames.html).

**F2. Space groups; lines are a last resort.** _(review #11)_

- The gap between groups is at least twice the gap inside one.
- A border separates panes in a workspace and the header from the tab bar. Nothing else gets one
  unless space can't do the job.

**F3. The header is the app's identity and its one primary action.** _(review #3)_

- **Order:** icon, name and status first; the address under them; the actions last.
- **One primary action:**
  - **Restart** while the app runs;
  - **Start** while it's stopped;
  - **Try again** after a failed start.
- **Everything else** (Stop, Open in the browser, App settings) is secondary. Above three
  secondary actions, they go in a **More** menu.
- **The name wraps; it never truncates to a few letters.** When the name and the actions don't
  fit on one line, the actions move under the name.

Example: [`header-and-tabs.html`](examples/header-and-tabs.html).

**F4. Hold the layout at 430×280 CSS px.** _(review #3)_

That's 200% zoom of the smallest window (860×560). At that size:

- The sidebar is an overlay, not a column. This applies below a 640 px content width (a
  container query on the shell), or whenever the user hides it.
- The header actions collapse to the primary action plus **More**.
- The tab bar scrolls sideways. The active tab is scrolled into view, and the edge fades to show
  there's more.
- Workspace panes stack: in Git, changes above the diff; in Code, the tree becomes a drawer.
- Nothing is cut off. Every control is reachable without horizontal page scrolling.

Use container queries (`@container`, `@md:`), not viewport media queries, so a tab adapts to the
room it actually has.

---

## 2. The tab bar

**T1. A real navigation bar with visible focus.** _(review #1)_

```tsx
<nav aria-label="App sections" className="… overflow-x-auto">
  <Link
    className="relative flex h-10 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    activeProps={{ "aria-current": "page", className: "text-foreground font-medium …" }}
  />
</nav>
```

- These are links (each tab is a URL), so they stay `<a>`, not `role="tab"`.
- The active one has `aria-current="page"` and an underline in `--primary`.
- **Focus is a ring, never only a colour change.** The active tab is already dark, so a colour
  change shows nothing.

**T2. Switching tabs is instant.** It happens tens of times a day, so there's no fade, slide or
skeleton flash when the data is already there (ADR-0046).

**T3. Tabs the user can't use are hidden, not disabled.** That's the current behaviour; keep it.
A tab that appears later, such as Git once there's a repository, comes in without animation.

---

## 3. Status is the source of truth

**S1. Everything on a tab follows the service's status first, then its data.** _(review #8)_

The status (`running`, `starting`, `stopped`, `failed`) decides what a number is allowed to say:

| Status           | Live values (CPU, memory, uptime, processes)                                |
| ---------------- | --------------------------------------------------------------------------- |
| running          | The value                                                                   |
| starting         | `—` with "Starting…"                                                        |
| stopped          | `—` with "Not running", the moment the status changes, not at the next poll |
| failed / crashed | `—` with "Not running", and the error alert above the tiles                 |

**S2. A live value moves on its own.** "Up for" ticks every second from `startedAt`. It doesn't
wait for the next stats poll.

**S3. One status vocabulary everywhere:**

- **The words:** Running, Starting, Stopped, Failed, Crashed.
- **The marks:** each word always pairs with the same dot and colour.
- **No colour on its own:** every status shows its word, or has it as the accessible name.

Example: [`metrics.html`](examples/metrics.html).

---

## 4. Numbers and type

**N1. Live numbers are set in the sans with tabular figures.** _(review #7)_

```tsx
<dd className="font-sans text-2xl font-medium leading-none tabular-nums">{value}</dd>
```

The display serif (`font-heading`, Instrument Serif) is for names and page titles only. Its "1"
reads as "l", so "111 MB" becomes "lll MB".

**N2. Units are smaller and muted.** `<span className="text-sm text-muted-foreground">MB</span>`
next to the number, so the number reads first.

**N3. A type scale with roles.** Use these and nothing in between. _(review #14)_

| Role                                | Classes                                                              |
| ----------------------------------- | -------------------------------------------------------------------- |
| App name                            | `font-heading text-2xl leading-tight tracking-tight`                 |
| Section title                       | `text-sm font-semibold`                                              |
| Body, rows, controls                | `text-sm` (14 px)                                                    |
| Metadata, hints                     | `text-xs text-muted-foreground` (12 px)                              |
| Code, logs                          | `font-mono text-(length:--code-font-size)` (13 px by default)        |
| Overline (section labels in a pane) | `text-xs font-medium uppercase tracking-wider text-muted-foreground` |

Nothing is smaller than 12 px. Counts in badges are `text-xs tabular-nums`.

**N4. Truncate only with a way back.** _(review #4)_

- **One line** gets a `title` and somewhere to see the whole value: the detail view, the editor,
  or the history entry.
- **Errors are never truncated to one line.** Use `line-clamp-2` and a **Show full error**
  disclosure, or open the detail view.
- **Paths** truncate in the middle (`…/src/routes/index.ts`), not at the end, since the end is
  the part that tells files apart.

---

## 5. Rows and lists

**R1. A row is either a control or content, never something in between.** _(review #10)_

- **Actionable rows:** a deployment, a commit or a changed file. The whole row is the link or
  button, with a hover, a focus ring and a trailing chevron or action.
- **Static rows** get no hover background.

**R2. Leading identity, trailing metadata.** Status dot, then the identifier (`#12`) and what
happened, then the time and duration on the trailing edge in `text-xs tabular-nums`.

**R3. Deployments have a detail view.** Clicking a deployment opens its output, the full error,
what triggered it and how long it took. The list stays a summary.

Example: [`rows-and-errors.html`](examples/rows-and-errors.html).

---

## 6. States

**ST1. Every tab designs five states before it ships.** _(review #6, #8)_

| State       | What it shows                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Loading     | A skeleton shaped like the real layout (tiles, rows, panes), shown only after 150 ms so fast loads never flash                       |
| Empty       | What this place is, why it's empty, and **one** next action ("No deployments yet. Start the app to make the first one." + **Start**) |
| Error       | What failed, in plain words; what to do next; a **Try again** button; a link to the output when there is one                         |
| No access   | Who can do this ("Ask someone who can put apps online…"), never a disabled screen                                                    |
| Engine down | The shell's "Start the engine" state, not a broken tab                                                                               |

**ST2. Every error names a way out.** Something like "cloudflared stopped" or "Having trouble" is
a finding until it says what to do and offers the button that does it.

Example: [`states.html`](examples/states.html).

---

## 7. Output and streams

**O1. stderr is marked by more than colour.** _(review #5)_

- A leading marker in the gutter, plus `sr-only` text: "error output".
- Colour is the third cue, not the only one.

**O2. A stream isn't a live region.** _(review #15)_

- The output box is `role="log"` with no extra `aria-live`.
- Changes of state ("Command exited with code 1", "App stopped") go to one stable
  `role="status"` region that's rendered empty first.

**O3. Follow the bottom, and say when you don't.** When the user scrolls up, following stops and
a **Jump to latest** button appears. New lines never animate.

Example: [`log-lines.html`](examples/log-lines.html).

---

## 8. Actions and words

**A1. Verb plus object, unique on the screen.** _(review #9)_

- **Stop app**, **Stop command**, **Stop tunnel**.
- **Clear finished commands**, not "Clear".
- An icon-only button's `aria-label` follows the same rule.

**A2. Destructive styling only for destruction.**

- **Red is for actions that delete or can't be undone:** Delete app, Discard changes.
- **Stopping isn't destructive.** It gets the outline style.

**A3. Undo over confirm, where it can be undone.**

- **Discarding a file's changes** can't be undone, so it confirms. The title names the action and
  the object ("Discard changes to server.js?").
- **Clearing finished commands** is low stakes, so it happens at once.

**A4. Feedback is announced.** "Address copied" and "Pushed" go to the status region (O2) as well
as appearing on screen. _(review #13)_

**A5. One vocabulary.**

| Use                                             | Not                                                         |
| ----------------------------------------------- | ----------------------------------------------------------- |
| app                                             | project, service (in the interface)                         |
| start / stop / restart                          | run / kill / reboot                                         |
| deployment (a start of the app)                 | build, release                                              |
| output                                          | logs (except "cloudflared output", which names the program) |
| put online / take offline (the tunnel)          | expose, publish (publish is Git's)                          |
| commit, push, pull, fetch, branch (the Git tab) | save, upload, sync                                          |

**A6. Times and numbers come from `Intl`.** _(review #12)_

- One helper: `Intl.RelativeTimeFormat(undefined, { numeric: "auto" })` for "2 minutes ago",
  and `Intl.DateTimeFormat` for the full date in `title`.
- Plurals use `Intl.PluralRules`, never `n === 1 ? "" : "s"`.

Example: [`actions.html`](examples/actions.html).

---

## 9. Keyboard and focus

**K1. Every interactive element shows `focus-visible:ring-2 focus-visible:ring-ring`.** _(review
#1, #2)_

- That includes the section tabs, the editor's file tabs, tree rows, list rows and the stat tiles
  if they become links.
- Inside a pane, use `ring-inset` so the ring isn't cut off by the pane's edge.

**K2. Composite widgets take one Tab stop.** _(review #2)_

| Widget               | Keys                                                                                    |
| -------------------- | --------------------------------------------------------------------------------------- |
| File tree            | ↑ ↓ move · → opens or enters · ← closes or goes to the parent · Home / End · type-ahead |
| Editor file tabs     | ← → move · Delete or Ctrl/⌘+W closes                                                    |
| Changed files (Git)  | ↑ ↓ move · Space stages or unstages · Enter opens the diff                              |
| Radio cards (Tunnel) | ← → or ↑ ↓ choose                                                                       |

Tab moves between widgets.

**K3. Shortcuts are listed where they act.**

- The tooltip on a button shows its shortcut (`Restart · Ctrl+R`).
- Ctrl/⌘+1…6 switch tabs.

---

## 10. Motion

These follow ADR-0046 and Emil Kowalski's standards.

**M1. What the keyboard does many times a day doesn't animate.** That covers tab switches, file
tabs, tree navigation and quick-open.

**M2. Animate to explain, not to decorate.**

- **A new deployment row:** slides in 8 px over 200 ms with `--ease-out`. It's rare, and it shows
  where the row came from.
- **Copied:** the check fades in over 150 ms.
- **Status dots:** pulse in opacity only while starting.

**M3. Numbers don't count up.** A live value changes in place, which is what `tabular-nums` is
for.

**M4. Reduced motion keeps fades and spinners and drops movement** (ADR-0046).

---

## 11. Before a rebuilt tab ships

**Steps:**

1. **Frames:** it uses one frame (F1) and holds at 430×280 CSS px (F4).
2. **States:** all five are designed (ST1). Render each with `/state-machine` and try the
   extremes with `/break`, both run by a person (jakubkrehel/skills).
3. **Keyboard:** a Tab walk shows a ring at every stop (K1), and composite widgets use arrows
   (K2).
4. **Words:** every status has a word (S3), every label is verb plus object (A1), and every
   error offers a way out (ST2).
5. **Reviews:** `better-interface` comes back with no HIGH findings, and `/review-animations`
   passes.

**The walkthrough (`full.mjs`) checks each tab for:**

- its focus rings;
- its stopped state;
- the 430×280 layout.

**Variants:** when a tab has more than one reasonable design, compare them with `/variant`
before building.
