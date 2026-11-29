import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { startTestDaemon, type TestDaemon } from "../testing/test-daemon.js";

const pipePath = (daemon: TestDaemon): string => {
  if (daemon.config.listen.kind !== "pipe") throw new Error("expected a pipe");
  return daemon.config.listen.path;
};

describe.skipIf(process.platform === "win32")("the local socket", () => {
  let daemon: TestDaemon | undefined;
  afterEach(async () => {
    vi.restoreAllMocks();
    await daemon?.close();
    daemon = undefined;
  });

  it("is owner-only, without ever narrowing the process umask", async () => {
    // The umask is process-wide: narrowing it while listening leaked into every process the
    // daemon spawned meanwhile (the startup tool checks made folders they couldn't write to).
    const umask = vi.spyOn(process, "umask");
    daemon = await startTestDaemon("pipe");
    expect(umask.mock.calls.filter((args) => args.length > 0)).toEqual([]);

    const socket = pipePath(daemon);
    expect(fs.statSync(socket).isSocket()).toBe(true);
    expect(fs.statSync(socket).mode & 0o777).toBe(0o600);
    expect(await daemon.client().system.hello()).toMatchObject({
      daemonVersion: expect.any(String),
    });
  });

  it("removes its socket on close", async () => {
    daemon = await startTestDaemon("pipe");
    const socket = pipePath(daemon);
    await daemon.close();
    daemon = undefined;
    expect(fs.existsSync(socket)).toBe(false);
  });
});
