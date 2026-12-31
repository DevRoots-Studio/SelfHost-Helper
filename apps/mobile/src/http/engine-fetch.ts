import { fromBase64, toBase64 } from "./base64.js";
import type { EngineHttpPlugin } from "./engine-http.js";

/** Engines write to an open event stream every few seconds; this much silence means it's dead. */
const STREAM_SILENCE_MS = 45_000;

/** A failed request, with a code the broker knows (`ECONNREFUSED`, `PIN_MISMATCH`, …). */
export class EngineRequestError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

let nextId = 0;

/** One question at a time, however many requests need its answer. */
let asking: Promise<void> | undefined;

/**
 * A `fetch` over the native client (ADR-0061): it can pin an engine's key, isn't bound by the
 * page's origin, and streams answers so server-sent events arrive as they are written.
 */
export function createEngineFetch(
  http: EngineHttpPlugin,
  fingerprint?: string,
): typeof globalThis.fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    request.signal.throwIfAborted();
    const body = request.body ? toBase64(new Uint8Array(await request.arrayBuffer())) : undefined;
    const send = () => sendRequest(http, request, body, fingerprint);
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof EngineRequestError) || error.code !== "LOCAL_NETWORK_ASK") throw error;
      asking ??= http.askForLocalNetwork().finally(() => (asking = undefined));
      await asking;
      request.signal.throwIfAborted();
      return send();
    }
  };
}

function sendRequest(
  http: EngineHttpPlugin,
  request: Request,
  body: string | undefined,
  fingerprint: string | undefined,
): Promise<Response> {
  const id = `r${++nextId}`;
  return new Promise<Response>((resolve, reject) => {
    let stream: ReadableStreamDefaultController<Uint8Array> | undefined;
    let silence: ReturnType<typeof setTimeout> | undefined;
    let watched = false;
    let over = false;

    const finish = (error?: unknown) => {
      if (over) return;
      over = true;
      clearTimeout(silence);
      request.signal.removeEventListener("abort", onAbort);
      if (error === undefined) stream?.close();
      else if (stream) stream.error(error);
      else reject(error);
    };
    const drop = (error: unknown) => {
      if (over) return;
      finish(error);
      void http.cancel({ id });
    };
    const onAbort = () => drop(request.signal.reason);
    const watch = () => {
      if (!watched) return;
      clearTimeout(silence);
      silence = setTimeout(
        () => drop(new EngineRequestError("ETIMEDOUT", "The engine went quiet")),
        STREAM_SILENCE_MS,
      );
    };
    request.signal.addEventListener("abort", onAbort);

    const failed = (error: unknown) => {
      const { code, message } = error as { code?: string; message?: string };
      finish(new EngineRequestError(code ?? "ECONNRESET", message ?? "The request failed"));
    };

    http
      .request(
        {
          id,
          url: request.url,
          method: request.method,
          headers: Object.fromEntries(request.headers.entries()),
          ...(body !== undefined && { body }),
          ...(fingerprint && { fingerprint }),
        },
        (event, error) => {
          if (over) return;
          if (!event) return failed(error);
          switch (event.type) {
            case "head": {
              const headers = new Headers(event.headers);
              watched = headers.get("content-type")?.startsWith("text/event-stream") ?? false;
              // These statuses can't carry a body.
              const empty = [204, 205, 304].includes(event.status);
              const answer = new ReadableStream<Uint8Array>({
                start: (controller) => {
                  stream = controller;
                },
                cancel: () => {
                  over = true;
                  clearTimeout(silence);
                  request.signal.removeEventListener("abort", onAbort);
                  void http.cancel({ id });
                },
              });
              resolve(new Response(empty ? null : answer, { status: event.status, headers }));
              return watch();
            }
            case "chunk":
              stream?.enqueue(fromBase64(event.data));
              return watch();
            case "end":
              return finish();
            case "error":
              return failed(event);
          }
        },
      )
      .catch(failed);
  });
}
