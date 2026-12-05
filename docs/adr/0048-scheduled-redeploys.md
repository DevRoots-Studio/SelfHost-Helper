# ADR-0048: Scheduled redeploys as queued jobs, with a small built-in cron reader

- **Status:** Accepted
- **Date:** 2026-12-05
- **Deciders:** Dead Signal

## Context

Besides deploying new commits (ADR-0034), people want an app redeployed at set times: a nightly
restart that clears a leak, a weekly fresh start. The engine already has a durable job queue
(ADR-0023), and `SCHEDULES_MANAGE` was reserved for this. Schedules have to survive restarts and
an engine that was off for days, and they mustn't need a network service.

## Decision

- **What a schedule is:** per service, one of _every day at HH:MM_, _every week on a day at HH:MM_,
  or a **5-field cron expression** (minute, hour, day of the month, month, day of the week, with
  `*`, lists, ranges, steps, English names and the `@daily`-style macros). Daily and weekly are
  cron expressions underneath. Times are in the **engine computer's time zone**, which the API
  returns so clients can say so.
- **Our own small cron reader** (`@selfhost/domain`, `automation/schedule.ts`) rather than a
  dependency: the subset is small, it needs no I/O, and it's fully unit-tested. When both day
  fields are restricted, either one matching is enough, as in Vixie cron. A time skipped when
  clocks go forward runs an hour later.
- **A run is a queued job** (`automation.schedule`), keyed per service and due at its time
  (`runAfter`), so it survives restarts like any job. The service's row keeps `scheduleNextRunAt`;
  a job whose time no longer matches it (the schedule changed) does nothing. At startup a schedule
  that lost its job gets a new one.
- **Missed runs run once:** a run that came due while the engine was off is simply overdue; it runs
  when the engine is back, and the next run is counted from then. A week away never brings a
  burst of redeploys.
- **What a run does:** redeploys from the service's saved plan, with trigger `schedule`. A stopped
  app is skipped (with the reason kept as the last result), so a schedule never starts something
  someone stopped on purpose.
- **Validation:** a schedule that never runs (30 February) is refused when it's saved.
- **Permissions:** setting a schedule needs `SCHEDULES_MANAGE` and `SERVICE_DEPLOY`; reading it
  needs `PROJECT_VIEW`. Changes and runs are audited.

## Consequences

- **Positive:** no new dependency; schedules are as durable as deployments; clear behaviour after
  downtime.
- **Negative / costs:** schedules follow the engine's clock, not each viewer's; a member in another
  time zone sees the engine's zone named next to the time. Only one schedule per service.
- **Follow-ups:** more than one schedule per service, and schedules for other actions (backups,
  restarts without a redeploy) if they're asked for.

## Alternatives considered

- **A cron library** (e.g. `cron-parser`): more than we need, and another package to keep within
  the minimum release age; the subset above is small enough to own.
- **An in-memory timer per schedule:** lost on restart, and it would need its own catch-up logic;
  the job queue already has both.
- **Running every missed slot after downtime:** surprising and useless for redeploys.
