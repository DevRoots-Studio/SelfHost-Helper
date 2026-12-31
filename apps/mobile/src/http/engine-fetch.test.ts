import { afterEach, describe, expect, it, vi } from "vitest";
import { fromBase64, toBase64 } from "./base64.js";
import { createEngineFetch } from "./engine-fetch.js";
import type { EngineHttpPlugin, HttpEvent, HttpRequest } from "./engine-http.js";

const base64 = (text: string) => toBase64(new TextEncoder().encode(text));

/** The native side, driven by hand. */
function fakeHttp() {
  const requests: HttpRequest[] = [];
  const cancelled: string[] = [];
  const asked = { count: 0 };
  let send: (event: HttpEvent | null, error?: { message: string; code?: string }) => void;
  const plugin: EngineHttpPlugin = {
    request: async (options, callback) => {
      requests.push(options);
      send = callback;
      return "callback";
    },
    cancel: async ({ id }) => void cancelled.push(id),
    askForLocalNetwork: async () => void asked.count++,
  };
  return {
    plugin,
    requests,
    cancelled,
    asked,
    send: (...args: Parameters<typeof send>) => send(...args),
  };
}

const head = (status: number, type = "application/json"): HttpEvent => ({
  type: "head",
  status,
  headers: { "content-type": type },
});

afterEach(() => vi.useRealTimers());

describe("createEngineFetch", () => {
  it("sends the request as it is, body and key included", async () => {
    const http = fakeHttp();
    const fetch = createEngineFetch(http.plugin, "SHA256:key");
    const pending = fetch("https://engine.example/api/x?a=1", {
      method: "POST",
      headers: { authorization: "Bearer sha_1", "content-type": "application/json" },
      body: '{"name":"Zoë"}',
    });
    await vi.waitFor(() => expect(http.requests).toHaveLength(1));
    const { body, ...request } = http.requests[0]!;
    expect(request).toMatchObject({
      url: "https://engine.example/api/x?a=1",
      method: "POST",
      headers: { authorization: "Bearer sha_1", "content-type": "application/json" },
      fingerprint: "SHA256:key",
    });
    expect(new TextDecoder().decode(fromBase64(body!))).toBe('{"name":"Zoë"}');

    http.send(head(200));
    http.send({ type: "chunk", data: base64('{"ok":') });
    http.send({ type: "chunk", data: base64("true}") });
    http.send({ type: "end" });
    expect(await (await pending).json()).toEqual({ ok: true });
  });

  it("asks for the local network when Android wants it, then sends the request again", async () => {
    const http = fakeHttp();
    const pending = createEngineFetch(http.plugin)("https://192.168.1.5:7443/api/x", {
      method: "POST",
      body: "hi",
    });
    await vi.waitFor(() => expect(http.requests).toHaveLength(1));
    http.send({ type: "error", code: "LOCAL_NETWORK_ASK", message: "" });
    await vi.waitFor(() => expect(http.requests).toHaveLength(2));
    expect(http.asked.count).toBe(1);
    expect(http.requests[1]!.body).toBe(http.requests[0]!.body);
    http.send({ type: "error", code: "LOCAL_NETWORK_DENIED", message: "" });
    await expect(pending).rejects.toMatchObject({ code: "LOCAL_NETWORK_DENIED" });
    expect(http.asked.count).toBe(1);
  });

  it("hands over events as they arrive, before the answer ends", async () => {
    const http = fakeHttp();
    const pending = createEngineFetch(http.plugin)("https://engine.example/api/events");
    await vi.waitFor(() => expect(http.requests).toHaveLength(1));
    http.send(head(200, "text/event-stream"));
    const reader = (await pending).body!.getReader();
    http.send({ type: "chunk", data: base64("data: 1\n\n") });
    expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: 1\n\n");
    await reader.cancel();
    expect(http.cancelled).toEqual([http.requests[0]!.id]);
  });

  it("reports failures with the code the broker knows", async () => {
    const http = fakeHttp();
    const pending = createEngineFetch(http.plugin)("https://engine.example/api/x");
    await vi.waitFor(() => expect(http.requests).toHaveLength(1));
    http.send({ type: "error", code: "ECONNREFUSED", message: "Failed to connect" });
    await expect(pending).rejects.toMatchObject({ code: "ECONNREFUSED" });
  });

  it("cancels the request when it is aborted", async () => {
    const http = fakeHttp();
    const abort = new AbortController();
    const pending = createEngineFetch(http.plugin)("https://engine.example/api/x", {
      signal: abort.signal,
    });
    await vi.waitFor(() => expect(http.requests).toHaveLength(1));
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(http.cancelled).toHaveLength(1);
  });

  it("gives up on an event stream that went silent, but not on a slow answer", async () => {
    vi.useFakeTimers();
    const http = fakeHttp();
    const fetch = createEngineFetch(http.plugin);

    const slow = fetch("https://engine.example/api/deploy");
    await vi.advanceTimersByTimeAsync(0);
    http.send(head(200));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    http.send({ type: "chunk", data: base64("{}") });
    http.send({ type: "end" });
    expect(await (await slow).json()).toEqual({});

    const events = fetch("https://engine.example/api/events");
    await vi.advanceTimersByTimeAsync(0);
    http.send(head(200, "text/event-stream"));
    const read = (await events).text();
    const outcome = expect(read).rejects.toMatchObject({ code: "ETIMEDOUT" });
    await vi.advanceTimersByTimeAsync(40_000);
    http.send({ type: "chunk", data: base64(": \n\n") }); // a keep-alive starts the wait over
    await vi.advanceTimersByTimeAsync(40_000);
    expect(http.cancelled).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(10_000);
    await outcome;
    expect(http.cancelled).toHaveLength(1);
  });

  it("carries any bytes", () => {
    const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => i % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
  });
});
