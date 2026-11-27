import { describe, expect, it } from "vitest";
import { resolveListenAddress } from "./listen-address.js";

describe("listen address", () => {
  it("defaults to the pipe, never TCP", () => {
    expect(resolveListenAddress(undefined).kind).toBe("pipe");
    expect(resolveListenAddress("pipe").kind).toBe("pipe");
    expect(resolveListenAddress("pipe:/tmp/x.sock")).toEqual({ kind: "pipe", path: "/tmp/x.sock" });
  });

  it("binds dev TCP to loopback only", () => {
    expect(resolveListenAddress("tcp:7420")).toEqual({
      kind: "tcp",
      host: "127.0.0.1",
      port: 7420,
    });
  });

  it("rejects invalid values", () => {
    expect(() => resolveListenAddress("tcp:99999")).toThrow();
    expect(() => resolveListenAddress("0.0.0.0:80")).toThrow();
  });
});
