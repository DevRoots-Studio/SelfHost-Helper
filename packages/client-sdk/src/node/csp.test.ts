import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildCsp, inlineScriptHashes } from "./csp.js";

const sha = (s: string) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

describe("renderer CSP", () => {
  it("hashes inline scripts and ignores external ones", () => {
    const html = `<script>a()</script><script type="module" src="/x.js"></script><script data-x="">b()</script>`;
    expect(inlineScriptHashes(html)).toEqual([sha("a()"), sha("b()")]);
  });

  it("leaves out what a <meta> tag can't say", () => {
    expect(buildCsp([])).toContain("frame-ancestors 'none'");
    expect(buildCsp([], { meta: true })).not.toContain("frame-ancestors");
  });

  it("never allows unsafe-inline or eval for scripts", () => {
    const csp = buildCsp([sha("a()")]);
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src"));
    expect(scriptSrc).toBe(`script-src 'self' ${sha("a()")}`);
    expect(csp).not.toMatch(/script-src[^;]*unsafe/);
    expect(csp).toContain("object-src 'none'");
  });
});
