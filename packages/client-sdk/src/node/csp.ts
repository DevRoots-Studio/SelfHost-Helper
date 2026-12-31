import { createHash } from "node:crypto";

const INLINE_SCRIPT = /<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi;

/** CSP hash sources for every inline <script> in an HTML document. */
export function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(INLINE_SCRIPT)].map(
    ([, body]) =>
      `'sha256-${createHash("sha256")
        .update(body ?? "", "utf8")
        .digest("base64")}'`,
  );
}

/**
 * Strict CSP for the client's page (ADR-0022): no remote code, no eval, inline scripts only by
 * exact hash. The page never talks to daemons directly — that goes through the broker (04-client),
 * so connect-src stays 'self'. In a `<meta>` tag, browsers ignore (and complain about)
 * `frame-ancestors`, so it's left out there.
 */
export function buildCsp(
  scriptHashes: readonly string[],
  options: { meta?: boolean } = {},
): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(" ")}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    ...(options.meta ? [] : ["frame-ancestors 'none'"]),
  ].join("; ");
}
