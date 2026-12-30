import { describe, expect, it } from "vitest";
import {
  appSubdomainFor,
  classifySubdomainHost,
  normalizeBaseDomain,
  reservedEngineSubdomain,
  resolveSubdomains,
  SUBDOMAIN_ROLES,
  SUBDOMAIN_SPECS,
} from "./subdomains.js";

describe("subdomains", () => {
  it("defines all five purpose-built subdomain roles with reasons", () => {
    expect(SUBDOMAIN_SPECS.map((s) => s.role)).toEqual([...SUBDOMAIN_ROLES]);
    for (const spec of SUBDOMAIN_SPECS) {
      expect(spec.reason.length).toBeGreaterThan(20);
    }
  });

  it("normalizes base domains and rejects invalid values", () => {
    expect(normalizeBaseDomain("  HTTPS://SHH.Example.COM/path ")).toBe("shh.example.com");
    expect(normalizeBaseDomain(".example.com.")).toBe("example.com");
    expect(normalizeBaseDomain("localhost")).toBeUndefined();
    expect(normalizeBaseDomain("127.0.0.1")).toBeUndefined();
    expect(normalizeBaseDomain("not a domain")).toBeUndefined();
  });

  it("resolves default and custom subdomain prefixes", () => {
    const defaults = resolveSubdomains("shh.example.com");
    expect(defaults).toMatchObject({
      baseDomain: "shh.example.com",
      api: "api.shh.example.com",
      join: "join.shh.example.com",
      hooks: "hooks.shh.example.com",
      status: "status.shh.example.com",
      appsBase: "apps.shh.example.com",
      appsPattern: "*.apps.shh.example.com",
    });

    const custom = resolveSubdomains("example.com", {
      api: "engine",
      join: "invite",
      hooks: "wh",
      status: "health",
      apps: "srv",
    });
    expect(custom).toMatchObject({
      api: "engine.example.com",
      join: "invite.example.com",
      hooks: "wh.example.com",
      status: "health.example.com",
      appsBase: "srv.example.com",
      appsPattern: "*.srv.example.com",
    });
  });

  it("rejects duplicate subdomain prefixes", () => {
    expect(() => resolveSubdomains("example.com", { api: "shared", hooks: "shared" })).toThrow(
      /unique/i,
    );
  });

  it("classifies Host headers and detects reserved engine subdomains", () => {
    const sub = resolveSubdomains("shh.example.com");
    expect(classifySubdomainHost("API.shh.example.com:443", sub)).toBe("api");
    expect(classifySubdomainHost("join.shh.example.com", sub)).toBe("join");
    expect(classifySubdomainHost("hooks.shh.example.com.", sub)).toBe("hooks");
    expect(classifySubdomainHost("status.shh.example.com", sub)).toBe("status");
    expect(classifySubdomainHost("blog.apps.shh.example.com", sub)).toBe("unknown");
    expect(classifySubdomainHost("api.shh.example.com", null)).toBe("unknown");

    expect(reservedEngineSubdomain("hooks.shh.example.com", sub)).toBe("hooks");
    expect(reservedEngineSubdomain("blog.apps.shh.example.com", sub)).toBeUndefined();
  });

  it("builds app hostnames under the apps namespace", () => {
    const sub = resolveSubdomains("shh.example.com");
    expect(appSubdomainFor(sub, "My App!")).toBe("my-app.apps.shh.example.com");
  });
});
