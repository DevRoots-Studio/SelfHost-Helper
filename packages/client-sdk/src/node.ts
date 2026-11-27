/**
 * Node-only transport helpers (Electron main process, CLI). Not for the renderer.
 * Exposed as `@selfhost/client-sdk/node`.
 */
import http from "node:http";
import os from "node:os";
import { localDaemonPipePath } from "@selfhost/contracts";
import { createDaemonClient, type DaemonClient, type DaemonClientOptions } from "./index.js";

/** The local daemon's default pipe/socket on this machine (ADR-0010). */
export function defaultLocalPipePath(): string {
  return localDaemonPipePath({
    platform: process.platform,
    username: os.userInfo().username,
    runtimeDir: process.env.XDG_RUNTIME_DIR ?? os.tmpdir(),
  });
}

/**
 * A `fetch` that sends HTTP over a named pipe (Windows) or unix socket.
 * Buffers request and response bodies — fine for RPC calls; streams use WebSockets.
 */
export function createPipeFetch(socketPath: string): typeof globalThis.fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
    const headers = Object.fromEntries(request.headers.entries());
    if (body) headers["content-length"] = String(body.length);

    return await new Promise<Response>((resolve, reject) => {
      const req = http.request(
        { socketPath, method: request.method, path: url.pathname + url.search, headers },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("error", reject);
          res.on("end", () => {
            const responseHeaders = new Headers();
            for (const [key, value] of Object.entries(res.headers)) {
              if (Array.isArray(value)) value.forEach((v) => responseHeaders.append(key, v));
              else if (value !== undefined) responseHeaders.set(key, value);
            }
            const status = res.statusCode ?? 500;
            const noBody = status === 204 || status === 304;
            resolve(
              new Response(noBody ? null : Buffer.concat(chunks), {
                status,
                headers: responseHeaders,
              }),
            );
          });
        },
      );
      req.on("error", reject);
      request.signal.addEventListener("abort", () => req.destroy(request.signal.reason as Error));
      req.end(body);
    });
  };
}

/** Typed client for the daemon on this machine, over its local pipe/socket. */
export function createLocalDaemonClient(
  socketPath: string = defaultLocalPipePath(),
  options: Pick<DaemonClientOptions, "headers"> = {},
): DaemonClient {
  // The host part is ignored by the pipe transport; it only has to be a valid URL.
  return createDaemonClient({
    ...options,
    url: "http://local-daemon",
    fetch: createPipeFetch(socketPath),
  });
}
