/**
 * Minimal static file server for static-output services, run as its own supervised process:
 * `node static-server.js <root>` listening on $PORT (127.0.0.1). Domains/HTTPS come from Caddy
 * later (ADR-0025). Dotfiles are never served (a project root may hold `.env`).
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".pdf": "application/pdf",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
};

/** Map a URL path to a file under `root`, or undefined if it would escape or is hidden. */
export function resolveRequestPath(root: string, urlPath: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0] ?? "/");
  } catch {
    return undefined;
  }
  if (decoded.includes("\0")) return undefined;
  const segments = decoded.split(/[\\/]+/).filter(Boolean);
  if (segments.some((s) => s === ".." || (s.startsWith(".") && s !== ".well-known"))) {
    return undefined;
  }
  const file = path.resolve(root, ...segments);
  const relative = path.relative(root, file);
  return relative.startsWith("..") || path.isAbsolute(relative) ? undefined : file;
}

function existingFile(file: string): string | undefined {
  try {
    const stat = fs.statSync(file);
    if (stat.isFile()) return file;
    if (stat.isDirectory()) {
      const index = path.join(file, "index.html");
      if (fs.statSync(index, { throwIfNoEntry: false })?.isFile()) return index;
    }
  } catch {
    // missing
  }
  return undefined;
}

export function createStaticServer(root: string): http.Server {
  const absoluteRoot = path.resolve(root);
  const spaFallback = path.join(absoluteRoot, "index.html");
  return http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { allow: "GET, HEAD" }).end();
      return;
    }
    const requested = resolveRequestPath(absoluteRoot, req.url ?? "/");
    let file = requested && existingFile(requested);
    // Single-page apps: unknown routes without a file extension get index.html.
    if (!file && requested && !path.extname(requested) && fs.existsSync(spaFallback)) {
      file = spaFallback;
    }
    if (!file) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
      return;
    }
    const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, {
      "content-type": type,
      "content-length": fs.statSync(file).size,
      "x-content-type-options": "nosniff",
      "cache-control": type.startsWith("text/html") ? "no-cache" : "public, max-age=300",
    });
    if (req.method === "HEAD") res.end();
    else fs.createReadStream(file).pipe(res);
  });
}

/** Serve `root` on 127.0.0.1:$PORT, as the app's process. Returns an exit code on bad input. */
export function runStaticServer(root: string | undefined): number | undefined {
  const port = Number(process.env.PORT);
  if (!root || !Number.isInteger(port) || port <= 0) {
    console.error("usage: PORT=<port> static-server <root>");
    return 2;
  }
  createStaticServer(root).listen(port, "127.0.0.1", () => {
    console.log(`Serving ${path.resolve(root)} on http://127.0.0.1:${port}`);
  });
  return undefined;
}

// Entry point when Node runs this file. Bundled into the single-file engine, this module's
// filename is the executable's, so the name check keeps it from running there.
const self = path.resolve(import.meta.filename);
if (
  /static-server\.[jt]s$/.test(self) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === self
) {
  const code = runStaticServer(process.argv[2]);
  if (code !== undefined) process.exit(code);
}
