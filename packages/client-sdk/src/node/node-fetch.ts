import type http from "node:http";
import { Readable } from "node:stream";

export type RequestFn = (
  options: http.RequestOptions,
  onResponse: (res: http.IncomingMessage) => void,
) => http.ClientRequest;

/**
 * A `fetch` on top of Node's `http.request` (or `https.request`), for transports `fetch` can't
 * do: pipes, unix sockets, pinned certificates. Buffers the request body; streams the response,
 * so server-sent events arrive as they are written.
 */
export function createNodeFetch(
  request: RequestFn,
  base: (url: URL) => http.RequestOptions,
): typeof globalThis.fetch {
  return async (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const body = req.body ? Buffer.from(await req.arrayBuffer()) : undefined;
    const headers = Object.fromEntries(req.headers.entries());
    if (body) headers["content-length"] = String(body.length);

    return await new Promise<Response>((resolve, reject) => {
      const outgoing = request(
        { ...base(url), method: req.method, path: url.pathname + url.search, headers },
        (res) => {
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (Array.isArray(value)) value.forEach((v) => responseHeaders.append(key, v));
            else if (value !== undefined) responseHeaders.set(key, value);
          }
          const status = res.statusCode ?? 500;
          const noBody = status === 204 || status === 304;
          if (noBody) res.resume();
          resolve(
            new Response(noBody ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), {
              status,
              headers: responseHeaders,
            }),
          );
        },
      );
      outgoing.on("error", reject);
      req.signal.addEventListener("abort", () => outgoing.destroy(req.signal.reason as Error));
      outgoing.end(body);
    });
  };
}
