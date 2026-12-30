/**
 * HTTPS transport for remote daemons (ADR-0010, ADR-0060):
 * - Direct connections pin the daemon's SPKI public key (`fingerprint` present).
 * - Tunneled / domain connections verify against trusted CAs (`fingerprint` omitted).
 */
import crypto from "node:crypto";
import https from "node:https";
import net from "node:net";
import type { Duplex } from "node:stream";
import tls from "node:tls";
import {
  createDaemonClient,
  type DaemonClient,
  type DaemonClientOptions,
} from "../daemon/client.js";
import { createNodeFetch } from "./node-fetch.js";

/** The daemon presented a different key than the one pinned: never send it anything. */
export class PinMismatchError extends Error {
  readonly code = "PIN_MISMATCH";
  constructor(
    readonly expected: string,
    readonly actual: string,
  ) {
    super(
      "This daemon's identity changed since you paired with it. Someone may be intercepting the connection, or the daemon was reinstalled. Pair again only if you trust the change.",
    );
  }
}

/** `SHA256:` + base64 of the SHA-256 of a DER public key (SPKI), as the daemon reports it. */
export function fingerprintOfSpki(spkiDer: Buffer): string {
  return `SHA256:${crypto.createHash("sha256").update(spkiDer).digest("base64")}`;
}

/**
 * An agent whose connections are handed to HTTP only after the server's key matched the pin, so
 * no request (and no token) ever reaches a server with another key. Chain and hostname checks are
 * replaced by the pin: the daemon's certificate is self-signed.
 */
export function createPinnedAgent(fingerprint: string): https.Agent {
  const agent = new https.Agent({ keepAlive: true });
  agent.createConnection = (options, callback) => {
    const host = options.host ?? "localhost";
    const socket = tls.connect({
      ...(options as tls.ConnectionOptions),
      rejectUnauthorized: false,
      ALPNProtocols: ["http/1.1"],
      ...(net.isIP(host) ? {} : { servername: host }),
    });
    const fail = (error: Error) => {
      socket.destroy();
      callback?.(error, undefined as unknown as Duplex);
    };
    socket.once("error", fail);
    socket.once("secureConnect", () => {
      socket.off("error", fail);
      const actual = fingerprintOfSpki(
        socket.getPeerX509Certificate()!.publicKey.export({
          type: "spki",
          format: "der",
        }),
      );
      if (actual !== fingerprint) return fail(new PinMismatchError(fingerprint, actual));
      callback?.(null, socket);
    });
    return undefined as unknown as Duplex;
  };
  return agent;
}

/** A `fetch` for `https://host:port` that only talks to the pinned key. */
export function createPinnedFetch(fingerprint: string): typeof globalThis.fetch {
  const agent = createPinnedAgent(fingerprint);
  return createNodeFetch(https.request, (url) => ({
    host: url.hostname.replace(/^\[|\]$/g, ""),
    port: url.port || 443,
    agent,
  }));
}

/**
 * A `fetch` for `https://…` behind a Cloudflare Tunnel or ACME domain: verifies TLS against
 * system-trusted CAs (or `ca` in tests) with hostname verification enabled (ADR-0060).
 */
export function createTrustedFetch(
  options: { ca?: string | Buffer | readonly (string | Buffer)[] } = {},
): typeof globalThis.fetch {
  const agent = new https.Agent({
    keepAlive: true,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    ALPNProtocols: ["http/1.1"],
    ...(options.ca ? { ca: options.ca as string | Buffer | (string | Buffer)[] } : {}),
  });
  return createNodeFetch(https.request, (url) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    return {
      host,
      port: url.port || 443,
      ...(net.isIP(host) ? {} : { servername: host }),
      agent,
    };
  });
}

/**
 * Typed client for a remote daemon (`https://…`). Uses SPKI key pinning when `fingerprint` is
 * given (direct self-signed TLS, ADR-0010), or standard CA-verified HTTPS when omitted (tunnels
 * and ACME domains, ADR-0060).
 */
export function createRemoteDaemonClient(
  url: string,
  fingerprint?: string,
  options: Pick<DaemonClientOptions, "headers"> = {},
): DaemonClient {
  if (!url.startsWith("https://")) throw new Error("Remote daemons are reached over https://");
  return createDaemonClient({
    ...options,
    url,
    fetch: fingerprint ? createPinnedFetch(fingerprint) : createTrustedFetch(),
  });
}
