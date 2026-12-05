import type { Schedule } from "@selfhost/contracts";

/**
 * Schedule math for scheduled redeploys (ADR-0047). A small 5-field cron reader, enough for
 * "minute hour day-of-month month day-of-week" with `*`, lists, ranges, steps and English names;
 * the daily and weekly presets are cron expressions underneath. Times are local to the computer
 * the code runs on (the engine's), as with cron itself.
 */

export class ScheduleError extends Error {}

interface Field {
  min: number;
  max: number;
  names?: readonly string[];
}

const FIELDS: readonly Field[] = [
  { min: 0, max: 59 }, // minute
  { min: 0, max: 23 }, // hour
  { min: 1, max: 31 }, // day of month
  {
    min: 1,
    max: 12,
    names: ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"],
  },
  // 7 is Sunday too, as in most crons.
  { min: 0, max: 7, names: ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] },
];
const FIELD_NAMES = ["minute", "hour", "day of the month", "month", "day of the week"];

const MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

export interface CronSpec {
  minutes: readonly number[];
  hours: readonly number[];
  days: ReadonlySet<number>;
  months: ReadonlySet<number>;
  weekdays: ReadonlySet<number>;
  /** Day of month and day of week were both restricted: either one matching is enough. */
  dayOrWeekday: boolean;
  daysRestricted: boolean;
  weekdaysRestricted: boolean;
}

function parseValue(text: string, field: Field, name: string): number {
  const lower = text.toLowerCase();
  const named = field.names?.indexOf(lower) ?? -1;
  if (named >= 0) return named + field.min;
  if (!/^\d{1,2}$/.test(text)) throw new ScheduleError(`“${text}” isn't a valid ${name}`);
  const value = Number(text);
  if (value < field.min || value > field.max) {
    throw new ScheduleError(`The ${name} must be between ${field.min} and ${field.max}`);
  }
  return value;
}

function parseField(text: string, field: Field, name: string): { values: number[]; any: boolean } {
  const values = new Set<number>();
  let any = false;
  for (const part of text.split(",")) {
    const [range = "", stepText] = part.split("/");
    if (part.split("/").length > 2) throw new ScheduleError(`“${part}” isn't a valid ${name}`);
    let step = 1;
    if (stepText !== undefined) {
      if (!/^\d{1,2}$/.test(stepText) || Number(stepText) === 0) {
        throw new ScheduleError(`“${part}” has an invalid step`);
      }
      step = Number(stepText);
    }
    let from: number;
    let to: number;
    if (range === "*") {
      from = field.min;
      to = field.max;
      if (stepText === undefined) any = true;
    } else if (range.includes("-")) {
      const [a = "", b = ""] = range.split("-");
      from = parseValue(a, field, name);
      to = parseValue(b, field, name);
      if (from > to) throw new ScheduleError(`“${range}” goes backwards`);
    } else {
      from = parseValue(range, field, name);
      to = stepText === undefined ? from : field.max;
    }
    for (let v = from; v <= to; v += step) values.add(v);
  }
  return { values: [...values].sort((x, y) => x - y), any };
}

/** Read a cron expression; throws a {@link ScheduleError} that says what's wrong. */
export function parseCron(expression: string): CronSpec {
  const text = MACROS[expression.trim().toLowerCase()] ?? expression.trim();
  const parts = text.split(/\s+/);
  if (parts.length !== 5) {
    throw new ScheduleError(
      "A cron expression has 5 parts: minute, hour, day of the month, month and day of the week",
    );
  }
  const [minute, hour, day, month, weekday] = parts.map((p, i) =>
    parseField(p, FIELDS[i]!, FIELD_NAMES[i]!),
  ) as [ReturnType<typeof parseField>, ...ReturnType<typeof parseField>[]];
  const weekdays = new Set(weekday!.values.map((d) => d % 7));
  return {
    minutes: minute.values,
    hours: hour!.values,
    days: new Set(day!.values),
    months: new Set(month!.values),
    weekdays,
    daysRestricted: !day!.any,
    weekdaysRestricted: !weekday!.any,
    dayOrWeekday: !day!.any && !weekday!.any,
  };
}

/** The cron expression a schedule stands for. */
export function cronOf(schedule: Schedule): string {
  if (schedule.kind === "cron") return schedule.expression;
  const [h, m] = schedule.time.split(":").map(Number) as [number, number];
  return schedule.kind === "daily" ? `${m} ${h} * * *` : `${m} ${h} * * ${schedule.day}`;
}

function dayMatches(spec: CronSpec, date: Date): boolean {
  if (!spec.months.has(date.getMonth() + 1)) return false;
  const day = spec.days.has(date.getDate());
  const weekday = spec.weekdays.has(date.getDay());
  if (spec.dayOrWeekday) return day || weekday;
  return (!spec.daysRestricted || day) && (!spec.weekdaysRestricted || weekday);
}

/** How far ahead to look before deciding an expression never runs (e.g. 30 February). */
const HORIZON_DAYS = 366 * 8;

/**
 * The first run strictly after `after` (epoch ms), or null when the schedule never runs. A time
 * that doesn't exist on a given day (in the hour skipped when clocks go forward) runs as the
 * clock reads after the jump, an hour later.
 */
export function nextRun(schedule: Schedule | CronSpec, after: number): number | null {
  const spec = "kind" in schedule ? parseCron(cronOf(schedule)) : schedule;
  const start = new Date(after);
  const day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  for (let i = 0; i < HORIZON_DAYS; i++) {
    if (dayMatches(spec, day)) {
      for (const h of spec.hours) {
        for (const m of spec.minutes) {
          const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
          if (at > after) return at;
        }
      }
    }
    day.setDate(day.getDate() + 1);
  }
  return null;
}

/** Check a schedule; throws a {@link ScheduleError} when it's invalid or never runs. */
export function validateSchedule(schedule: Schedule, now: number): number {
  const next = nextRun(schedule, now);
  if (next === null) throw new ScheduleError("That schedule never runs");
  return next;
}
