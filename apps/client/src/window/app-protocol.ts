import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildCsp, inlineScriptHashes } from "@selfhost/client-sdk/node";
import { net, protocol } from "electron";

export const APP_SCHEME = "app";
export const APP_ORIGIN = `${APP_SCHEME}://ui`;

/** Must run before `app.whenReady()`. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/**
 * Resolve a request path inside `root`, refusing anything that escapes it.
 * Returns undefined for traversal attempts.
 */
export function resolveInside(root: string, requestPath: string): string | undefined {
  const resolved = path.resolve(root, `.${path.posix.normalize(`/${requestPath}`)}`);
  const base = root.endsWith(path.sep) ? root : root + path.sep;
  return resolved === root || resolved.startsWith(base) ? resolved : undefined;
}

/**
 * Serve the built client UI from `root` over app://ui/ (ADR-0022).
 * Unknown paths fall back to the SPA shell so client-side routes work on reload.
 */
export function serveClientUi(root: string): void {
  const shellPath = path.join(root, "_shell.html");
  const shellHtml = fs.readFileSync(shellPath, "utf8");
  const csp = buildCsp(inlineScriptHashes(shellHtml));

  protocol.handle(APP_SCHEME, async (request) => {
    const { host, pathname } = new URL(request.url);
    if (host !== "ui") return new Response("Not found", { status: 404 });

    const file = resolveInside(root, decodeURIComponent(pathname));
    if (!file) return new Response("Forbidden", { status: 403 });

    const isAsset = fs.existsSync(file) && fs.statSync(file).isFile();
    if (isAsset && !file.endsWith(".html")) return net.fetch(pathToFileURL(file).toString());

    return new Response(shellHtml, {
      headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": csp },
    });
  });
}
