# ADR-0035: Client UI foundation — Base UI, T3 Code–style design, Effect atoms, React Compiler

- **Status:** Accepted
- **Date:** 2026-11-28

## Context

The first screens (Milestones 2–3) used ad-hoc Tailwind and TanStack Query. Before adding more features the UI needs a
real design system and a state model that never re-renders more than what changed. The visual reference is
[T3 Code](https://github.com/pingdotgg/t3code) (MIT): neutral zinc surfaces, one indigo accent, true-black dark mode,
hairline borders, compact geometry, and settings shown as grouped rows (title and description left, control right).
The layout reference is our own V0: title bar, a sidebar with Home and collapsible app groups, tabs per app, and
settings with a left nav.

## Decision

- **Primitives: [Base UI](https://base-ui.com) (`@base-ui/react`).** Accessible, unstyled, stable (1.x), and what T3 Code
  builds on. Our styled wrappers live in `apps/client-ui/src/components/ui`. Vercel's UI SDK was considered; it is a
  separate behaviours library (no Base UI inside) in early beta, so it is not used for now.
- **Design tokens modeled on T3 Code** (`src/styles/theme.css`): semantic CSS variables (`--background`, `--card`,
  `--primary`, `--sidebar-*`, …) for light and dark, consumed by Tailwind 4 `@theme`. The tokens are adapted with
  attribution in `THIRD_PARTY_NOTICES.md`; T3 Code's name, logo and branding are never used.
- **Theme:** light, dark or system, stored per device. In the Electron client the main process mirrors it to
  `nativeTheme.themeSource` and the title-bar overlay so native chrome matches.
- **State: Effect atoms (`effect/reactivity` + `@effect/atom-react`) for all shared state**, replacing TanStack Query.
  Daemon data is a family of small atoms keyed by connection and resource; components subscribe to exactly the atom they
  render. Polled data is compared structurally and only published when it changed, so polling does not re-render.
  Transient form input stays in component state.
- **React Compiler** (Babel preset via `@vitejs/plugin-react`) memoises components and hooks automatically.
- **Nested route layouts** (TanStack Router): the shell (title bar, sidebar) and the app header stay mounted; switching
  an app tab re-renders only the tab outlet.
- **Sidebar groups are per device** (local storage), not workspace data.

## Consequences

- One consistent look and interaction model across every screen; new screens compose `components/ui`.
- Effect becomes a client dependency (≈ tree-shaken to what we use). The daemon is unaffected (ADR-0006 stands).
- Atoms make data loading explicit (`AsyncResult`), with Suspense for first loads and no loading flashes on refresh.
