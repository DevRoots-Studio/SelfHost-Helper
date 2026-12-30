import { describe, expect, it } from "vitest";
import { createRemoteDaemonClient, createTrustedFetch } from "./pinned-transport.js";

describe("remote daemon transport", () => {
  it("refuses plain http:// URLs for remote daemons", () => {
    expect(() => createRemoteDaemonClient("http://api.example.com")).toThrow(/https:\/\//);
    expect(() =>
      createRemoteDaemonClient("http://127.0.0.1:7443", `SHA256:${"A".repeat(43)}=`),
    ).toThrow(/https:\/\//);
  });

  it("creates a client both with a pinned fingerprint and with CA-verified HTTPS", () => {
    const pinned = createRemoteDaemonClient("https://127.0.0.1:7443", `SHA256:${"A".repeat(43)}=`);
    const caVerified = createRemoteDaemonClient("https://api.example.com");
    expect(pinned.system.hello).toBeTypeOf("function");
    expect(caVerified.system.hello).toBeTypeOf("function");
    expect(createTrustedFetch()).toBeTypeOf("function");
  });
});
