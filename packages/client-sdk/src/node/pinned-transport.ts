/** HTTPS to a remote daemon, trusting exactly the public key pinned at pairing (ADR-0010). */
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

/** Typed client for a remote daemon (`https://…`), pinned to its fingerprint. */
export function createRemoteDaemonClient(
  url: string,
  fingerprint: string,
  options: Pick<DaemonClientOptions, "headers"> = {},
): DaemonClient {
  if (!url.startsWith("https://")) throw new Error("Remote daemons are reached over https://");
  return createDaemonClient({ ...options, url, fetch: createPinnedFetch(fingerprint) });
}
