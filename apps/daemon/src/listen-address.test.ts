import { describe, expect, it } from "vitest";
import { defaultPipePath, resolveListenAddress } from "./listen-address.js";

describe("listen address", () => {
  it("uses a per-user named pipe on Windows", () => {
    expect(defaultPipePath("win32", "Abo Me")).toBe("\\\\.\\pipe\\selfhost-daemon-Abo_Me");
  });

  it("uses a per-user unix socket elsewhere", () => {
    expect(defaultPipePath("linux", "abo", "/run/user/1000")).toBe(
      "/run/user/1000/selfhost-daemon-abo.sock",
    );
  });

  it("defaults to the pipe, never TCP", () => {
    expect(resolveListenAddress(undefined).kind).toBe("pipe");
    expect(resolveListenAddress("pipe").kind).toBe("pipe");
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
