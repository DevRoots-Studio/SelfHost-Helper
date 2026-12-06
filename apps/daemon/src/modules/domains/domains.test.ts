import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { caddyConfig, normalizeHostname } from "./caddy-config.js";
import { CADDY_DIGESTS, caddyTarget } from "./caddy-install.js";
import { CaddyProcess, explain } from "./caddy-process.js";
import { domainStatus } from "./domain-status.js";

describe("hostnames", () => {
  it("takes what people paste, and refuses what isn't a domain", () => {
    expect(normalizeHostname(" https://App.Example.com/path ")).toBe("app.example.com");
    expect(normalizeHostname("blog.example.com.")).toBe("blog.example.com");
    expect(normalizeHostname("app.localhost")).toBe("app.localhost");
    for (const bad of [
      "localhost",
      "192.168.1.10",
      "-bad.example.com",
      "a..b.com",
      "spa ce.com",
      "",
    ]) {
      expect(normalizeHostname(bad), bad).toBeNull();
    }
  });
});

describe("caddyConfig", () => {
  it("routes each domain to its app, on the chosen ports, with the admin API off", () => {
    const config = caddyConfig({
      routes: [{ hostname: "app.example.com", port: 41001 }],
      settings: { httpPort: 8080, httpsPort: 8443, email: "me@example.com" },
      storageDir: "/data/caddy",
    });
    expect(config.admin).toEqual({ disabled: true });
    expect(config.apps.http).toMatchObject({ http_port: 8080, https_port: 8443 });
    expect(config.apps.http.servers.selfhost.listen).toEqual([":8443"]);
    expect(config.apps.http.servers.selfhost.routes[0]).toMatchObject({
      match: [{ host: ["app.example.com"] }],
      handle: [{ handler: "reverse_proxy", upstreams: [{ dial: "127.0.0.1:41001" }] }],
    });
    expect(JSON.stringify(config)).toContain("me@example.com");
    const noEmail = caddyConfig({
      routes: [],
      settings: { httpPort: 80, httpsPort: 443, email: null },
      storageDir: "/d",
    });
    expect("tls" in noEmail.apps).toBe(false);
  });
});

describe("domain status", () => {
  const running = { state: "running" as const, error: null };
  it("is secure once the certificate is obtained, and says DNS problems plainly", () => {
    expect(domainStatus("a.example.com", running, []).state).toBe("waiting");
    expect(
      domainStatus("a.example.com", running, [
        { msg: "certificate obtained successfully", identifier: "a.example.com" },
      ]),
    ).toEqual({ state: "secure", message: null });
    const dns = domainStatus("a.example.com", running, [
      {
        level: "error",
        identifier: "a.example.com",
        error: "DNS problem: NXDOMAIN looking up A for a.example.com",
      },
    ]);
    expect(dns.state).toBe("error");
    expect(dns.message).toMatch(/doesn't point anywhere/);
    expect(domainStatus("a.example.com", { state: "failed", error: "no" }, []).state).toBe("error");
  });

  it("explains ports it can't use", () => {
    expect(explain("listen tcp :443: bind: permission denied")).toMatch(/port 443/);
    expect(explain("listen tcp :80: bind: address already in use")).toMatch(/Another program/);
  });
});

describe("caddyTarget", () => {
  it("has a pinned SHA-512 for every computer the app runs on", () => {
    for (const [p, a] of [
      ["linux", "x64"],
      ["linux", "arm64"],
      ["darwin", "x64"],
      ["darwin", "arm64"],
      ["win32", "x64"],
      ["win32", "arm64"],
    ] as const) {
      expect(CADDY_DIGESTS[caddyTarget(p, a)!]).toMatch(/^[0-9a-f]{128}$/);
    }
  });
});

// The real thing, where a Caddy binary is given (SELFHOST_TEST_CADDY): an app served at its
// domain over HTTPS. *.localhost names get a certificate from Caddy's own CA, no internet needed.
const caddyBin = process.env.SELFHOST_TEST_CADDY;
describe.skipIf(!caddyBin)("Caddy, for real", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-caddy-"));
  const app = http.createServer((_q, s) => s.end("hello through caddy"));
  const caddy = new CaddyProcess({ dataDir: tmp, executable: async () => caddyBin! });
  afterAll(async () => {
    await caddy.shutdown();
    app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("serves an app at its domain over HTTPS", { timeout: 60_000 }, async () => {
    await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
    const port = (app.address() as { port: number }).port;
    const httpsPort = 20000 + Math.floor(Math.random() * 20000);
    await caddy.apply(
      caddyConfig({
        routes: [{ hostname: "app.localhost", port }],
        settings: { httpPort: httpsPort + 1, httpsPort, email: null },
        storageDir: path.join(tmp, "data"),
      }),
    );
    for (let i = 0; i < 100 && caddy.state !== "running"; i++) {
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(caddy.state, caddy.error ?? "").toBe("running");
    let body = "";
    for (let i = 0; i < 40 && body !== "hello through caddy"; i++) {
      body = await new Promise<string>((resolve) => {
        const req = https.get(
          {
            host: "127.0.0.1",
            port: httpsPort,
            servername: "app.localhost",
            headers: { host: "app.localhost" },
            rejectUnauthorized: false,
          },
          (res) => {
            let text = "";
            res.on("data", (d) => (text += String(d)));
            res.on("end", () => resolve(text));
          },
        );
        req.on("error", (e) => resolve(`error: ${e.message}`));
      });
      if (body !== "hello through caddy") await new Promise((r) => setTimeout(r, 250));
    }
    expect(body).toBe("hello through caddy");
    await caddy.apply(null);
    expect(caddy.state).toBe("off");
  });
});
