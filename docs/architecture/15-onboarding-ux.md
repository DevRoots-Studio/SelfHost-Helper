# 15 — Onboarding & UX for non-developers

(ADR-0021)

## Principles

1. **Explain before asking.** Never ask for a path, port or command before the user knows why.
2. **Plain language first, details on demand.** "Your website is running" — with an "Advanced" disclosure for PIDs,
   commands and ports.
3. **Every error has a next step.** Errors map to human explanations + a fix action (capability fixes, retry, docs).
4. **Safe to experiment.** Sample apps and undo-able actions; destructive actions always confirm and say what happens.
5. **Never a dead end.** Missing tools show *why* and *how to fix* (ADR-0015).

## First-run flow

```mermaid
flowchart TD
    W[Welcome] --> WHO[Who is this for?<br/>people who want to run apps<br/>without being developers]
    WHO --> WHAT[What does it do?<br/>run · keep alive · watch · share apps]
    WHAT --> WHEN[When to use it<br/>your PC vs a server, examples]
    WHEN --> CONCEPTS[3 core ideas<br/>Workspace · Project · Service]
    CONCEPTS --> TEL[Privacy: help improve SelfHost Helper?<br/>opt-in analytics]
    TEL --> CHOOSE{Try a sample app first?}
    CHOOSE -- yes --> SAMPLE[Pick a sample<br/>website · API · full-stack]
    SAMPLE --> RUN[Run it · open it in the browser]
    RUN --> PLAY[Guided play:<br/>change a text → see it update<br/>view logs · restart · share via tunnel]
    PLAY --> OWN
    CHOOSE -- no --> OWN[Add your own app<br/>folder · GitHub link]
    OWN --> DONE[Dashboard + contextual tips]
```

- Resumable and skippable at every step; replayable from Help.
- v0 upgraders get a shorter "What's new in V1" variant after import.
- Remote daemon onboarding (server) has its own short guide: install script → pair → first app.

## Sample apps (`/samples`)

| Sample | Teaches | Stack |
|---|---|---|
| Hello Website | Run, open, edit text, see change | Static HTML |
| Notes API | Logs, restart, env vars | Node (Fastify) or Python (FastAPI) |
| Todo Full-stack | Multiple services in one project, database, exposure | Vite frontend + API + SQLite/Postgres |

Each sample has an in-app guided "quest" (checklist of small tasks) and doubles as an E2E/detector fixture in CI.

## Ongoing UX patterns

- **Status language:** Running · Starting · Stopped · Needs attention · Crashed (with reason).
- **Contextual tips** on first visit of each screen (dismissible, tracked per user).
- **Command palette** (Ctrl/Cmd+K) for power users.
- **Accessibility:** keyboard navigation, focus states, color-blind-safe status colors, reduced motion setting.
- **English only** (UI strings still kept in one place per feature, not scattered in components).
