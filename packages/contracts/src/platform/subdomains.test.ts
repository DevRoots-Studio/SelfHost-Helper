import { describe, expect, it } from "vitest";
import {
  activeAppHostPattern,
  appSubdomainFor,
  checkAppHostname,
  classifySubdomainHost,
  normalizeBaseDomain,
  parseAppHostPattern,
  parseWorkspaceDomain,
  reservedEngineSubdomain,
  resolveSubdomains,
  suggestedAppSubdomain,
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

  it("normalizes base domains and wildcard workspace domains and rejects invalid values", () => {
    expect(normalizeBaseDomain("  HTTPS://SHH.Example.COM/path ")).toBe("shh.example.com");
    expect(normalizeBaseDomain("*.workspace1.domain.com")).toBe("workspace1.domain.com");
    expect(normalizeBaseDomain(".example.com.")).toBe("example.com");
    expect(normalizeBaseDomain("localhost")).toBeUndefined();
    expect(normalizeBaseDomain("127.0.0.1")).toBeUndefined();
    expect(normalizeBaseDomain("not a domain")).toBeUndefined();

    expect(parseWorkspaceDomain("*.workspace1.domain.com")).toEqual({
      baseDomain: "workspace1.domain.com",
      wildcardApps: true,
    });
    expect(parseWorkspaceDomain("workspace1.domain.com")).toEqual({
      baseDomain: "workspace1.domain.com",
      wildcardApps: false,
    });
    expect(parseWorkspaceDomain("*.*.domain.com")).toBeUndefined();
  });

  it("resolves default, wildcard root, and custom subdomain prefixes", () => {
    const defaults = resolveSubdomains("shh.example.com");
    expect(defaults).toMatchObject({
      baseDomain: "shh.example.com",
      api: "api.shh.example.com",
      join: "join.shh.example.com",
      hooks: "hooks.shh.example.com",
      status: "status.shh.example.com",
      appsBase: "apps.shh.example.com",
      appsPattern: "*.apps.shh.example.com",
      appHostPattern: null,
    });

    const wildcardRoot = resolveSubdomains("*.workspace1.domain.com");
    expect(wildcardRoot).toMatchObject({
      baseDomain: "workspace1.domain.com",
      prefixes: { api: "api", join: "join", hooks: "hooks", status: "status", apps: "" },
      api: "api.workspace1.domain.com",
      join: "join.workspace1.domain.com",
      hooks: "hooks.workspace1.domain.com",
      status: "status.workspace1.domain.com",
      appsBase: "workspace1.domain.com",
      appsPattern: "*.workspace1.domain.com",
    });
    expect(appSubdomainFor(wildcardRoot, "My App!")).toBe("my-app.workspace1.domain.com");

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

  it("supports exact per-role hostname overrides and rejects collisions", () => {
    const overridden = resolveSubdomains("workspace1.domain.com", undefined, {
      overrides: {
        api: "engine.custom.io",
        join: "invite.domain.com",
        hooks: "hooks-ws1.domain.com",
        status: "uptime.custom.io",
        apps: "*.workspace1.domain.com",
      },
      appHostPattern: "*.workspace1.domain.com",
    });
    expect(overridden).toMatchObject({
      api: "engine.custom.io",
      join: "invite.domain.com",
      hooks: "hooks-ws1.domain.com",
      status: "uptime.custom.io",
      appsBase: "workspace1.domain.com",
      appsPattern: "*.workspace1.domain.com",
      appHostPattern: "*.workspace1.domain.com",
      overrides: {
        api: "engine.custom.io",
        join: "invite.domain.com",
        hooks: "hooks-ws1.domain.com",
        status: "uptime.custom.io",
        apps: "workspace1.domain.com",
      },
    });
    expect(reservedEngineSubdomain("engine.custom.io", overridden)).toBe("api");
    expect(reservedEngineSubdomain("invite.domain.com", overridden)).toBe("join");

    expect(() =>
      resolveSubdomains("example.com", undefined, {
        overrides: { api: "shared.example.com", hooks: "shared.example.com" },
      }),
    ).toThrow(/unique/i);
  });

  it("rejects duplicate subdomain prefixes", () => {
    expect(() => resolveSubdomains("example.com", { api: "shared", hooks: "shared" })).toThrow(
      /unique/i,
    );
  });

  it("parses and matches glob and regex app hostname patterns", () => {
    const glob = parseAppHostPattern("*.workspace1.domain.com");
    expect(glob.ok).toBe(true);
    if (glob.ok) {
      expect(glob.compiled.kind).toBe("glob");
      expect(glob.compiled.test("blog.workspace1.domain.com")).toBe(true);
      expect(glob.compiled.test("BLOG.workspace1.domain.com")).toBe(true);
      expect(glob.compiled.test("a.b.workspace1.domain.com")).toBe(false);
      expect(glob.compiled.test("workspace1.domain.com")).toBe(false);
      expect(glob.compiled.test("blog.other.com")).toBe(false);
    }

    const deepGlob = parseAppHostPattern("**.workspace1.domain.com");
    expect(deepGlob.ok).toBe(true);
    if (deepGlob.ok) {
      expect(deepGlob.compiled.test("a.b.workspace1.domain.com")).toBe(true);
    }

    const regex = parseAppHostPattern("/^(web|api)-[a-z0-9-]+\\.workspace1\\.domain\\.com$/i");
    expect(regex.ok).toBe(true);
    if (regex.ok) {
      expect(regex.compiled.kind).toBe("regex");
      expect(regex.compiled.test("web-docs.workspace1.domain.com")).toBe(true);
      expect(regex.compiled.test("api-v2.workspace1.domain.com")).toBe(true);
      expect(regex.compiled.test("blog.workspace1.domain.com")).toBe(false);
    }

    expect(parseAppHostPattern("/[unterminated/").ok).toBe(false);
    expect(parseAppHostPattern("/(a+)+\\.example\\.com$/").ok).toBe(false);
    expect(parseAppHostPattern("/^(a|aa)+\\.example\\.com$/").ok).toBe(false);
    expect(parseAppHostPattern("notadomain").ok).toBe(false);

    // Pathological glob completes in linear time without backtracking.
    const trickyGlob = parseAppHostPattern(`${"*a".repeat(10)}.example.com`);
    expect(trickyGlob.ok).toBe(true);
    if (trickyGlob.ok) {
      const start = performance.now();
      expect(trickyGlob.compiled.test(`${"a".repeat(48)}b.example.com`)).toBe(false);
      expect(performance.now() - start).toBeLessThan(200);
    }
  });

  it("validates suggested app hostnames to avoid reserved engine subdomains and pattern mismatches", () => {
    const rootWild = resolveSubdomains("*.example.com");
    expect(suggestedAppSubdomain(rootWild, "api")).toBe("api-app.example.com");
    expect(suggestedAppSubdomain(rootWild, "blog")).toBe("blog.example.com");

    const strictRegex = resolveSubdomains("*.example.com", undefined, {
      appHostPattern: "/^prod-[a-z0-9-]+\\.example\\.com$/",
    });
    expect(suggestedAppSubdomain(strictRegex, "blog")).toBeNull();
    expect(suggestedAppSubdomain(strictRegex, "prod-blog")).toBe("prod-blog.example.com");
  });

  it("validates app hostnames against reserved engine subdomains and workspace patterns", () => {
    const sub = resolveSubdomains("*.workspace1.domain.com", undefined, {
      appHostPattern: "/^[a-z0-9-]+\\.workspace1\\.domain\\.com$/",
    });
    expect(activeAppHostPattern(sub)).toBe("/^[a-z0-9-]+\\.workspace1\\.domain\\.com$/");
    expect(checkAppHostname("blog.workspace1.domain.com", sub)).toEqual({
      ok: true,
      pattern: "/^[a-z0-9-]+\\.workspace1\\.domain\\.com$/",
    });
    expect(checkAppHostname("api.workspace1.domain.com", sub)).toMatchObject({
      ok: false,
      reason: "reserved",
      role: "api",
    });
    expect(checkAppHostname("blog.other.com", sub)).toMatchObject({
      ok: false,
      reason: "pattern-mismatch",
    });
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
