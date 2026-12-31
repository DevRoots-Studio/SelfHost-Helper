import type { Domain } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { publicUrl } from "./app-url";

const domain = (hostname: string, state: Domain["state"]) => ({ hostname, state }) as Domain;
const online = { state: "online", publicUrl: "https://a.trycloudflare.com" } as const;

describe("publicUrl", () => {
  it("prefers the app's own working domain to its tunnel", () => {
    expect(publicUrl([domain("shop.example.com", "secure")], online)).toBe(
      "https://shop.example.com",
    );
  });

  it("uses the tunnel while a domain isn't ready", () => {
    expect(publicUrl([domain("shop.example.com", "error")], online)).toBe(online.publicUrl);
  });

  it("has nothing to open without either", () => {
    expect(publicUrl()).toBeNull();
    expect(publicUrl([], { state: "off", publicUrl: null })).toBeNull();
  });
});
