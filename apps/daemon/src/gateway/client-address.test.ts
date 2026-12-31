import { describe, expect, it } from "vitest";
import { clientAddress, isLoopback } from "./client-address.js";

describe("clientAddress", () => {
  it("is the socket's address, whatever a header claims", () => {
    expect(
      clientAddress({
        socketAddress: "192.168.1.9",
        viaTunnel: false,
        connectingIp: "203.0.113.7",
      }),
    ).toBe("192.168.1.9");
  });

  it("is who Cloudflare says, through the engine's tunnel", () => {
    const via = (connectingIp: string | string[] | undefined) =>
      clientAddress({ socketAddress: "127.0.0.1", viaTunnel: true, connectingIp });
    expect(via("203.0.113.7")).toBe("203.0.113.7");
    // One home or phone has a whole /64 to pick addresses from.
    expect(via("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(via("2001:0db8:1:2:bbbb:cccc:dddd:eeee")).toBe("2001:db8:1:2::/64");
    expect(via("2001:db8::1")).toBe("2001:db8:0:0::/64");
    // Missing or nonsense: the shared address, never no address.
    expect(via(undefined)).toBe("127.0.0.1");
    expect(via("not an address")).toBe("127.0.0.1");
    expect(via(["1.1.1.1", "2.2.2.2"])).toBe("127.0.0.1");
  });
});

describe("isLoopback", () => {
  it("knows this computer's own addresses", () => {
    expect(["127.0.0.1", "127.0.0.2", "::1", "::ffff:127.0.0.1"].every(isLoopback)).toBe(true);
    expect(["192.168.1.2", "::ffff:10.0.0.1", undefined].some(isLoopback)).toBe(false);
  });
});
