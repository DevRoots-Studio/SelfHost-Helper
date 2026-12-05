import net from "node:net";
import { describe, expect, it } from "vitest";
import { allocatePort, isPortFree } from "./ports.js";

describe("allocatePort", () => {
  it("skips ports owned by services and ports in use", async () => {
    const busy = net.createServer();
    await new Promise<void>((r) => busy.listen(0, "127.0.0.1", r));
    const port = (busy.address() as net.AddressInfo).port;
    try {
      const range = { first: port, last: port + 2 };
      expect(await allocatePort([], undefined, range)).toBe(port + 1);
      expect(await allocatePort([port + 1], () => Promise.resolve(true), range)).toBe(port);
      await expect(allocatePort([port, port + 1, port + 2], undefined, range)).rejects.toThrow(
        /No free port/,
      );
    } finally {
      busy.close();
    }
  });

  it("counts a port as taken when a program listens on every address", async () => {
    // listen(port) with no host binds every address; macOS and Windows still let 127.0.0.1 be
    // bound beside it, so only a connection shows the port is taken.
    const wide = net.createServer();
    await new Promise<void>((r) => wide.listen(0, r));
    const port = (wide.address() as net.AddressInfo).port;
    try {
      expect(await isPortFree(port)).toBe(false);
    } finally {
      await new Promise((r) => wide.close(r));
    }
    expect(await isPortFree(port)).toBe(true);
  });
});
