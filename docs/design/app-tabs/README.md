# App tabs: design rules

What goes inside the tabs (lists, editors, forms, charts, the prompt) has its own round: [tab contents](../tab-contents/README.md).

The ground rules for rebuilding an app's page and its tabs (Overview, Console, Code, Git,
Tunnel, Deployments, and the app settings dialog).

- **[review.md](review.md):** the evidence. An interface review of the tabs as they are today,
  with 15 ranked findings, what was verified and what wasn't.
- **[guidelines.md](guidelines.md):** the rules that answer it. Each rule names the findings it
  comes from and the example that shows it.
- **[examples/](examples/index.html):** standalone pages showing the rules, most of them beside
  today's behaviour. They load the client's tokens through Tailwind's browser build. Nothing in
  the app imports them, so they can't change the UI. Open `examples/index.html` in a browser.

**Made with these skills:**

| Skill                                   | Used for                 |
| --------------------------------------- | ------------------------ |
| `better-interface` (jakubkrehel/skills) | The review               |
| `better-accessibility`                  | Its accessibility domain |
| `better-layout`                         | Its layout domain        |
| `better-writing`                        | Its writing domain       |
| `better-typography`                     | Its typography domain    |
| Emil Kowalski's animation standards     | The motion rules         |

`/state-machine`, `/break` and `/variant` (also jakubkrehel/skills) are for the rebuild itself,
and only a person can start them. The guidelines say where each one fits.
