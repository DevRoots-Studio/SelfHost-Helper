import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStaticServer, resolveRequestPath } from "./static-server.js";

describe("resolveRequestPath", () => {
  const root = path.resolve("/srv/site");

  it("maps URL paths into the root", () => {
    expect(resolveRequestPath(root, "/")).toBe(root);
    expect(resolveRequestPath(root, "/css/app.css?v=2")).toBe(path.join(root, "css", "app.css"));
    expect(resolveRequestPath(root, "/a%20b.png")).toBe(path.join(root, "a b.png"));
  });

  it("refuses escapes and hidden files", () => {
    for (const bad of [
      "/../etc/passwd",
      "/%2e%2e/secret",
      "/..%5c..%5cwindows",
      "/.env",
      "/.git/config",
      "/sub/.htpasswd",
      "/%00",
      "/%E0%A4%A",
    ]) {
      expect(resolveRequestPath(root, bad), bad).toBeUndefined();
    }
    expect(resolveRequestPath(root, "/.well-known/security.txt")).toBe(
      path.join(root, ".well-known", "security.txt"),
    );
  });
});

describe("static server", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-static-"));
  const server = createStaticServer(root);
  let base = "";

  beforeAll(async () => {
    fs.writeFileSync(path.join(root, "index.html"), "<h1>home</h1>");
    fs.writeFileSync(path.join(root, "app.js"), "console.log(1)");
    fs.writeFileSync(path.join(root, ".env"), "SECRET=1");
    fs.mkdirSync(path.join(root, "docs"));
    fs.writeFileSync(path.join(root, "docs", "index.html"), "<h1>docs</h1>");
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("serves files with their content type and folder index pages", async () => {
    const js = await fetch(`${base}/app.js`);
    expect(js.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await js.text()).toBe("console.log(1)");
    expect(await (await fetch(`${base}/docs/`)).text()).toBe("<h1>docs</h1>");
  });

  it("falls back to index.html for app routes, but not for missing files", async () => {
    expect(await (await fetch(`${base}/settings/profile`)).text()).toBe("<h1>home</h1>");
    expect((await fetch(`${base}/missing.png`)).status).toBe(404);
  });

  it("never serves dotfiles and only answers GET/HEAD", async () => {
    const env = await fetch(`${base}/.env`);
    expect(await env.text()).not.toContain("SECRET");
    expect((await fetch(`${base}/`, { method: "POST" })).status).toBe(405);
  });
});
