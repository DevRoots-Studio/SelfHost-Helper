import { isMobileApp } from "./device/phone";

let clock: Intl.DateTimeFormat | undefined;

/** When a line of output was printed, to the second. */
export function logTime(ts: number): string {
  clock ??= new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    // No AM or PM on a phone: the line itself needs the room.
    ...(isMobileApp() && { hourCycle: "h23" as const }),
  });
  return clock.format(ts);
}
