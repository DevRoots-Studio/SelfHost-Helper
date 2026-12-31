import { randomBytes } from "node:crypto";

let lastMs = 0;
let counter = 0;

/**
 * RFC 9562 UUIDv7 (ADR-0024): 48-bit epoch-ms timestamp, then a 12-bit counter (rand_a) that keeps
 * ids generated in the same millisecond strictly increasing, then 62 random bits.
 */
export function uuidv7(now: number = Date.now()): string {
  if (now > lastMs) {
    lastMs = now;
    counter = randomBytes(2).readUInt16BE() & 0x7ff; // random start, leaves headroom
  } else {
    counter++;
    if (counter > 0xfff) {
      // Counter exhausted within one millisecond: borrow the next millisecond.
      lastMs++;
      counter = 0;
    }
  }

  const bytes = randomBytes(16);
  const ms = lastMs;
  bytes[0] = Math.floor(ms / 2 ** 40) & 0xff;
  bytes[1] = Math.floor(ms / 2 ** 32) & 0xff;
  bytes[2] = (ms >>> 24) & 0xff;
  bytes[3] = (ms >>> 16) & 0xff;
  bytes[4] = (ms >>> 8) & 0xff;
  bytes[5] = ms & 0xff;
  bytes[6] = 0x70 | ((counter >>> 8) & 0x0f); // version 7
  bytes[7] = counter & 0xff;
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f); // variant 10

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * An id that sorts after `id`, for rows whose order matters. Ids of one process always do; after
 * a restart with the clock set back, new ones would sort before older rows.
 */
export function uuidv7After(id: string): string {
  const time = uuidv7Time(id);
  // One past it, so the counter can't end up below the other's.
  if (time >= lastMs && time >= Date.now()) return uuidv7(time + 1);
  return uuidv7();
}

/** Epoch-ms timestamp embedded in a UUIDv7. */
export function uuidv7Time(id: string): number {
  return parseInt(id.replace(/-/g, "").slice(0, 12), 16);
}
