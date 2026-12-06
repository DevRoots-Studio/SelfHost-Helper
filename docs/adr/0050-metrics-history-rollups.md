# ADR-0050: Metrics history as minute and hour rollups in the database

- **Status:** Accepted
- **Date:** 2026-12-06
- **Deciders:** Dead Signal

## Context

The Overview showed CPU and memory only for the few minutes it had been open: the engine sampled
an app only while someone looked at it, and kept the samples in memory. 12-observability asks for
history "tiered: raw 5 s for 24 h → 1 min rollups for 7 days → 1 h rollups for 30+ days", stored
in the database and kept by rollup jobs.

Raw 5 s samples for 24 h are 17,280 rows per app per day, written one at a time. Nothing in the
app needs that grain after the fact: the live chart already shows the last minutes from memory,
and a 24-hour chart is 1,440 points at a minute each, more than a chart can draw.

## Decision

- **Every running app is sampled** for its history, whether or not anyone watches: every 10 s in
  the background (fast enough for a minute's average and peak, cheap enough on Windows, where the
  process table is read through PowerShell), every 2 s while someone watches, as before.
- **Two tiers in one table**, `service_metrics` (SQLite and Postgres): per app, a row per
  **minute** (kept 7 days) and per **hour** (kept 90 days), each with the average and peak CPU and
  memory and how many samples made it. CPU is stored in tenths of a percent, so every column is an
  integer, like the rest of the schema.
- The engine sums samples into the current minute in memory and **writes a minute when it ends**
  (and on shutdown). A second write to the same period merges (weighted averages, higher peaks),
  so a restart mid-minute loses nothing.
- **Once an hour** it rolls the last 24 completed hours of minutes into hour rows, replacing any
  that exist (idempotent, and it catches up after the engine was off), then drops rows past their
  retention.
- **Reading** (`stats.history`, the See metrics permission): 1 hour and 24 hours come from minute
  rows plus the minute under way; 7 and 30 days from hour rows plus the hour under way, computed
  from its minutes. Periods while the app wasn't running have no point: a gap, not zeros.
- No raw tier in the database. Live samples stay in memory for the live chart.

## Consequences

- The Overview can show a day, a week or a month, with peaks, after the fact.
- About 1,440 small rows per running app per day, then 24 per day after a week; at most about
  12,000 rows per app.
- Retention is fixed (7 and 90 days); making it a setting, like log retention, is a later change.
- Prometheus and OTLP export (12-observability) can read the same rows later.
