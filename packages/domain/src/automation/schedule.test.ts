import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ScheduleError, cronOf, nextRun, parseCron, validateSchedule } from "./schedule.js";

const originalTz = process.env.TZ;
// Node picks up a changed TZ on the next date call.
const inZone = (tz: string) => {
  process.env.TZ = tz;
};
beforeEach(() => inZone("UTC"));
afterAll(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

const at = (iso: string) => new Date(iso).getTime();
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

describe("presets", () => {
  it("runs daily at the time, today when it's still ahead, else tomorrow", () => {
    const daily = { kind: "daily", time: "03:30" } as const;
    expect(iso(nextRun(daily, at("2026-12-05T01:00:00Z")))).toBe("2026-12-05T03:30:00.000Z");
    expect(iso(nextRun(daily, at("2026-12-05T03:30:00Z")))).toBe("2026-12-06T03:30:00.000Z");
    expect(iso(nextRun(daily, at("2026-12-31T23:59:00Z")))).toBe("2027-01-01T03:30:00.000Z");
  });

  it("runs weekly on the day (0 = Sunday)", () => {
    // 2026-12-05 is a Saturday.
    const monday = { kind: "weekly", day: 1, time: "09:00" } as const;
    expect(iso(nextRun(monday, at("2026-12-05T12:00:00Z")))).toBe("2026-12-07T09:00:00.000Z");
    const saturday = { kind: "weekly", day: 6, time: "18:15" } as const;
    expect(iso(nextRun(saturday, at("2026-12-05T12:00:00Z")))).toBe("2026-12-05T18:15:00.000Z");
    expect(iso(nextRun(saturday, at("2026-12-05T18:15:00Z")))).toBe("2026-12-12T18:15:00.000Z");
  });

  it("are cron expressions underneath", () => {
    expect(cronOf({ kind: "daily", time: "03:05" })).toBe("5 3 * * *");
    expect(cronOf({ kind: "weekly", day: 0, time: "23:59" })).toBe("59 23 * * 0");
  });

  it("follow the computer's time zone", () => {
    inZone("America/New_York");
    const daily = { kind: "daily", time: "03:00" } as const;
    // 03:00 in New York in December is 08:00 UTC.
    expect(iso(nextRun(daily, at("2026-12-05T00:00:00Z")))).toBe("2026-12-05T08:00:00.000Z");
  });

  it("survive clocks going forward and back", () => {
    inZone("Europe/Berlin");
    // 2027-03-28: 02:00 → 03:00 in Berlin, so 02:30 doesn't exist that day.
    const daily = { kind: "daily", time: "02:30" } as const;
    const spring = nextRun(daily, at("2027-03-27T12:00:00Z"));
    expect(iso(spring)).toBe("2027-03-28T01:30:00.000Z");
    // The next day is a normal day again.
    expect(iso(nextRun(daily, spring!))).toBe("2027-03-29T00:30:00.000Z");
    // 2027-10-31: 03:00 → 02:00, so 02:30 happens twice; it runs once.
    const autumn = nextRun(daily, at("2027-10-30T12:00:00Z"));
    expect(iso(autumn)).toBe("2027-10-31T00:30:00.000Z");
    expect(iso(nextRun(daily, autumn!))).toBe("2027-11-01T01:30:00.000Z");
  });
});

describe("cron expressions", () => {
  const next = (expr: string, from: string) =>
    iso(nextRun({ kind: "cron", expression: expr }, at(from)));

  it("handles steps, ranges, lists and names", () => {
    expect(next("*/15 * * * *", "2026-12-05T10:07:00Z")).toBe("2026-12-05T10:15:00.000Z");
    expect(next("0 9-17/4 * * *", "2026-12-05T10:00:00Z")).toBe("2026-12-05T13:00:00.000Z");
    expect(next("0 0 * * mon-fri", "2026-12-05T10:00:00Z")).toBe("2026-12-07T00:00:00.000Z");
    expect(next("30 6 1,15 * *", "2026-12-05T10:00:00Z")).toBe("2026-12-15T06:30:00.000Z");
    expect(next("0 0 1 jan *", "2026-12-05T10:00:00Z")).toBe("2027-01-01T00:00:00.000Z");
    expect(next("0 12 * * 7", "2026-12-05T10:00:00Z")).toBe("2026-12-06T12:00:00.000Z");
    expect(next("@hourly", "2026-12-05T10:00:00Z")).toBe("2026-12-05T11:00:00.000Z");
  });

  it("matches either day when both day fields are set, like cron", () => {
    // The 1st of the month, or any Monday.
    expect(next("0 0 1 * 1", "2026-12-02T00:00:00Z")).toBe("2026-12-07T00:00:00.000Z");
    expect(next("0 0 1 * 1", "2026-12-29T00:00:00Z")).toBe("2027-01-01T00:00:00.000Z");
  });

  it("finds rare dates", () => {
    expect(next("0 0 29 2 *", "2026-12-05T00:00:00Z")).toBe("2028-02-29T00:00:00.000Z");
  });

  it("says what's wrong with a bad expression", () => {
    const fails = (expr: string, message: RegExp) => expect(() => parseCron(expr)).toThrow(message);
    fails("* * * *", /5 parts/);
    fails("60 * * * *", /minute must be between 0 and 59/);
    fails("* 24 * * *", /hour must be between 0 and 23/);
    fails("* * 0 * *", /day of the month must be between 1 and 31/);
    fails("* * * * funday", /isn't a valid day of the week/);
    fails("*/0 * * * *", /invalid step/);
    fails("5-1 * * * *", /goes backwards/);
    expect(() => parseCron("x")).toThrow(ScheduleError);
  });

  it("refuses a schedule that never runs", () => {
    expect(() =>
      validateSchedule({ kind: "cron", expression: "0 0 31 2 *" }, at("2026-12-05T00:00:00Z")),
    ).toThrow(/never runs/);
    expect(validateSchedule({ kind: "daily", time: "00:00" }, at("2026-12-05T00:00:00Z"))).toBe(
      at("2026-12-06T00:00:00Z"),
    );
  });
});
