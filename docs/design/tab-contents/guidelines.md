# Rules for the contents of the app tabs

These rules add to the [app tab rules](../app-tabs/guidelines.md). Those rules cover the page: frames, header, tab bar, status, numbers, rows, states, output, actions, keyboard and motion. These cover what people work with inside a tab:

- lists of files, commits and variables;
- panes;
- editors and forms;
- charts;
- the command prompt.

Each rule names the findings it answers, written **R#** for the [review](review.md). Each rule also names the example that shows it, in [examples/](examples/index.html). The vocabulary, the type scale and the states come from the first round's rules and aren't repeated.

## 1. Unsaved work is never lost quietly (W)

**W1. Anything that can discard edits asks first, by name, and offers Save.** (R3, R13)

- Use one dialog for unsaved work:
  - title: "Save changes to server.js?";
  - body: "Your changes are lost if you don't save them.";
  - buttons: **Save**, **Don't save** and **Cancel**, with Save as the primary.
- Never use `window.confirm`: its OK and Cancel don't say what they do.
- The same dialog covers every way edits can be dropped:
  - closing a tab;
  - closing the app's page;
  - Reload after a conflict.
- A changed tab carries the state in its name, for example "server.js, unsaved". The dot is `aria-hidden`.
- Example: `unsaved.html`.

**W2. What arrives from elsewhere never overwrites what someone is typing.** (R3)

- When the saved copy changes while there are local edits, keep the edits and show a notice above them.
  - For a file that changed on disk: "server.js changed on disk." with **Keep my version** and **Load theirs (drops your changes)**.
  - For environment variables: "Someone else saved these variables." with **Keep editing** and **Load theirs**.
- With no local edits, load the new copy quietly.
- Example: `unsaved.html`.

**W3. One save model per kind of control, inside one surface.** (R10)

- A single control (a switch, a select, colour, icon) saves as soon as it changes and says "Saved" in a status region. It doesn't need a Save button.
- Text the person types (a name, a hostname) saves on Enter or when it loses focus. It shows the same "Saved".
- A set that's only valid together (environment variables, a tunnel token with its hostname) is a form with one **Save** button. Leaving it with unsaved rows uses W1.
- When a saved value needs a restart, the notice that says so has the **Restart app** button in it.
- Example: `forms.html`.

## 2. Lists (L)

**L1. A row is one control. Its actions are its siblings.** (R1)

- The row is a `<button>` (or `<a>` when it opens a place). Stage, Discard and other row actions sit next to it in the same `<li>`, never inside it.
- Never nest controls in a `role="button"` or in a `<button>`.
- In the DOM, the row's own control comes first and its actions after it, so Tab reaches the file, then its actions.
- Example: `lists.html`.

**L2. Row actions can be seen without hunting.** (R11)

- The selected row shows its actions at full strength. The other rows show them at low emphasis (`text-muted-foreground/60`), never at `opacity-0`.
- Every action also has a keyboard path from the row, for example Space to stage or unstage and Delete to discard (with W1's rules for discarding).
- Example: `lists.html`.

**L3. Status letters, arrows and counts are also words.** (R1, R12)

- A letter like `M` stays visible and gets an `sr-only` word beside it ("Changed"). An `aria-label` on a `<span>` isn't read.
- Ahead and behind read as "2 to push, 1 to pull". The arrows are `aria-hidden`.
- Counts use `Intl.PluralRules`.
- Example: `lists.html`.

## 3. Panes (P)

**P1. Under 40rem of room, a list-and-detail pair shows one pane at a time.** (R2)

- Git's changes and diff, Code's tree and editor, and app settings' sections and form are list-and-detail pairs.
- On a narrow container (`@max-[40rem]:`), the list fills the width. Choosing an item shows the detail with a **Back to changes** button, and Back returns focus to that item.
- The list pane is never a fixed width beside a detail that can shrink to nothing. Use `grid-cols-[minmax(14rem,20rem)_minmax(0,1fr)]`, and switch to one column under 40rem.
- Example: `panes.html`.

**P2. The detail pane says what to do when nothing is chosen.** (from the first round's ST1)

"Choose a file to see what changed in it." The detail pane is never blank.

## 4. Errors inside a tab (E)

**E1. An error appears whole, where the action was, with the way out.** (R7)

- No `truncate` on an error. Show it as an alert under the control that failed: two lines, then **Show full error**, as in the first round's R3.
- Put the git or tool output in a disclosure under a plain sentence: "Couldn't switch to main: your changes to server.js would be overwritten."
- The alert has the button that fixes it, or that shows the thing to fix ("Show changes").
- Example: `errors.html`.

**E2. A failure never renders as content.** (R4)

- When loading or reloading a file fails, the editor shows the error and **Try again**. It never shows an empty document, and the status bar never says "Saved" for content it didn't load.
- The same goes for a failed diff, log or list: show the error state, not an empty one.
- Example: `errors.html`.

**E3. Empty means "nothing yet". It says what will appear there, and how.** (R15)

- Console output: "The app's output shows up here when it starts."
- Console commands: "Commands you run show up here. Try npm install."
- Never use "Nothing here yet." on its own.

## 5. Inputs and their results (I)

**I1. An input's mode is said in words that stay while typing.** (R6)

- When Enter would go to a running command instead of starting a new one, a label in front of the prompt says so: "Typing into npm run dev". Use the input's own `<label>`, so screen readers read it as well.
- Colour can repeat the mode, but never carries it alone. The placeholder can't carry it either, because it disappears as soon as you type.
- Example: `prompt.html`.

**I2. Submit buttons stay enabled; what's missing is said on submit.** (R9)

- Commit, Save, Put it online and Create stay enabled.
- On submit with something missing, put the reason next to the field and focus it:
  - "Write a commit message";
  - "Enter an email with an @";
  - "Paste the tunnel token".
- Mark the field with `aria-invalid` and point `aria-describedby` at the reason.
- **Exception:** a destructive confirm that asks you to type the object's name.
- Examples: `forms.html`, `prompt.html`.

**I3. Every action ends by saying what happened.** (R8)

- Use a `role="status"` region that is on the page before the action:
  - "Committed 4d44aad: Change the greeting";
  - "Hash copied";
  - "Pushed 2 commits".
- Errors use the alert from E1.
- The message clears after a few seconds, or when the next action starts. Messages that carry an action (an undo, a restart) stay until dismissed.
- Example: `prompt.html`.

## 6. Charts (D)

**D1. A chart has a text equivalent and a keyboard path.** (R5)

- Above each chart, a line of text gives the current value, the peak and the average over the window, for example "Now 0.5% · Peak 4.1% · Average 0.9%".
- The chart is focusable (`tabindex="0"`, `role="img"`), and its name is the summary.
  - Left and right arrows move a marker point by point.
  - Each point is announced through a `role="status"` region: "12:04:30, 1.2%". Home and End jump to the first and last point.
- The hover tooltip stays for pointer users, and it shows the same thing the keyboard marker shows.
- Example: `chart.html`.

**D2. Chart wording comes from Intl.** (R5)

"Over the last minute", "Over the last 5 minutes". Use `Intl.PluralRules` or `Intl.RelativeTimeFormat`, never `${n} minutes`.

## 7. Output (O, continued)

**O4. A system notice is said once, where it applies, not on every line.** (R14)

- Print a fallback or warning that holds for the whole run once, when the app starts. It also goes in the Overview as a notice with what to do: "Node 20 couldn't be downloaded, so this app runs on Node 18 from this computer. Install Node 20 or set the version in App settings."
- Commands don't repeat it.

## 8. Checklist for a rebuilt tab's contents

Add these to the first round's checklist:

- [ ] Typing in every editable place, then closing, reloading or receiving a newer copy, never loses the text without a W1 dialog.
- [ ] Every list row is one control, and its actions are siblings (check the DOM: no control inside a `role="button"` or `<button>`).
- [ ] At 430×280, every pane's content can be reached: one pane at a time, with Back.
- [ ] Every error is readable in full and has the button that fixes it, and no failure shows as empty content.
- [ ] Every action that succeeds says so in a status region.
- [ ] Each chart's summary is in text, and the arrow keys walk its points.
- [ ] `/state-machine` lists the states of each editor and form: clean, edited, saving, saved, conflict and failed. `/break` covers fast double submits, a connection lost mid-save and a file changed during a save.
