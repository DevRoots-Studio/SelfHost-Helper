import { describe, expect, it, vi } from "vitest";
import { fromBase64 } from "../http/base64.js";
import { saveFile } from "./device.js";
import { WakeWatch } from "./wake.js";

describe("saveFile", () => {
  it("writes a large file in pieces, in order", async () => {
    const bytes = Uint8Array.from({ length: 1_300_000 }, (_, i) => i % 251);
    const pieces: Uint8Array[] = [];
    const ends: boolean[] = [];
    const device = {
      createFile: vi.fn(async () => ({ saved: true })),
      writeFile: async ({ data, last }: { data: string; last: boolean }) => {
        pieces.push(fromBase64(data));
        ends.push(last);
      },
    };
    const log = new Blob([bytes], { type: "text/plain;charset=utf-8" });
    expect(await saveFile(log, "a.log", device)).toBe(true);
    expect(device.createFile).toHaveBeenCalledWith({ name: "a.log", mimeType: "text/plain" });
    expect(ends).toEqual([false, false, true]);
    expect(Buffer.concat(pieces).equals(Buffer.from(bytes))).toBe(true);
  });

  it("writes nothing when the person cancels", async () => {
    const writeFile = vi.fn();
    const device = { createFile: async () => ({ saved: false }), writeFile };
    expect(await saveFile(new Blob(["x"]), "a.log", device)).toBe(false);
    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe("WakeWatch", () => {
  it("wakes the broker after a while away or on another network, not after a glance", () => {
    let now = 0;
    const wake = vi.fn();
    const watch = new WakeWatch(wake, () => now);
    watch.activeChanged(true); // the app opening
    watch.activeChanged(false);
    now += 3000;
    watch.activeChanged(true);
    expect(wake).not.toHaveBeenCalled();
    watch.activeChanged(false);
    now += 60_000;
    watch.activeChanged(true);
    expect(wake).toHaveBeenCalledTimes(1);
    watch.networkChanged();
    expect(wake).toHaveBeenCalledTimes(2);
  });
});
