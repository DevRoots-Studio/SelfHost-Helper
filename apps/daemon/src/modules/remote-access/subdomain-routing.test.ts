import { resolveSubdomains } from "@selfhost/contracts";
import { describe, expect, it } from "vitest";
import { checkSubdomainRoute } from "./subdomain-routing.js";

const subdomains = resolveSubdomains("shh.example.com");

describe("subdomain route isolation", () => {
  it("never restricts local pipe requests or direct/quick hosts", () => {
    expect(
      checkSubdomainRoute({
        transport: "local",
        host: "hooks.shh.example.com",
        method: "GET",
        url: "/system/hello",
        subdomains,
      }),
    ).toEqual({ allow: true });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "demo.trycloudflare.com",
        method: "GET",
        url: "/join?code=A&address=demo.trycloudflare.com",
        subdomains,
      }),
    ).toEqual({ allow: true });
  });

  it("isolates hooks.<domain> strictly to /hooks/*", () => {
    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "hooks.shh.example.com",
        method: "POST",
        url: "/hooks/abc123",
        subdomains,
      }),
    ).toEqual({ allow: true });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "hooks.shh.example.com",
        method: "GET",
        url: "/system/hello",
        subdomains,
      }),
    ).toMatchObject({ allow: false, status: 404 });
  });

  it("isolates join.<domain> strictly to GET / and GET /join", () => {
    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "join.shh.example.com",
        method: "GET",
        url: "/join?code=ABCD&address=api.shh.example.com",
        subdomains,
      }),
    ).toEqual({ allow: true });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "join.shh.example.com",
        method: "GET",
        url: "/",
        subdomains,
      }),
    ).toEqual({ allow: true });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "join.shh.example.com",
        method: "POST",
        url: "/invites/redeem",
        subdomains,
      }),
    ).toMatchObject({ allow: false, status: 404 });
  });

  it("isolates status.<domain> strictly to GET / and GET /health", () => {
    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "status.shh.example.com",
        method: "GET",
        url: "/health",
        subdomains,
      }),
    ).toEqual({ allow: true });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "status.shh.example.com",
        method: "GET",
        url: "/projects",
        subdomains,
      }),
    ).toMatchObject({ allow: false, status: 404 });
  });

  it("keeps api.<domain> focused on API routes and blocks webhooks/join", () => {
    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "api.shh.example.com",
        method: "GET",
        url: "/system/hello",
        subdomains,
      }),
    ).toEqual({ allow: true });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "api.shh.example.com",
        method: "POST",
        url: "/hooks/abc",
        subdomains,
      }),
    ).toMatchObject({ allow: false, status: 404 });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "api.shh.example.com",
        method: "GET",
        url: "/join",
        subdomains,
      }),
    ).toMatchObject({ allow: false, status: 404 });

    // Percent-encoded and malformed paths cannot bypass API subdomain exclusions.
    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "api.shh.example.com",
        method: "POST",
        url: "/%68ooks/abc",
        subdomains,
      }),
    ).toMatchObject({ allow: false, status: 404 });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "api.shh.example.com",
        method: "GET",
        url: "/%6aoin",
        subdomains,
      }),
    ).toMatchObject({ allow: false, status: 404 });

    expect(
      checkSubdomainRoute({
        transport: "network",
        host: "api.shh.example.com",
        method: "GET",
        url: "/%ZZbad",
        subdomains,
      }),
    ).toMatchObject({ allow: false, status: 400 });
  });
});
