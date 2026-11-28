import type { Server as HttpServer } from "node:http";
import tls from "node:tls";
import type { TlsIdentity } from "../../core/tls/certificate.js";

/**
 * The remote HTTPS listener (ADR-0010). It terminates TLS and hands each decrypted connection to
 * the daemon's one HTTP server, so remote clients reach exactly the same API as the local pipe.
 * Requests arriving this way count as `network` transport (never `local`).
 */
export class RemoteListener {
  #server: tls.Server | undefined;
  readonly #sockets = new Set<tls.TLSSocket>();

  constructor(private readonly http: () => HttpServer) {}

  get listening(): boolean {
    return this.#server?.listening ?? false;
  }

  /** (Re)start on `host:port` with this identity. */
  async start(host: string, port: number, identity: TlsIdentity): Promise<{ port: number }> {
    await this.stop();
    const server = tls.createServer(
      {
        key: identity.key,
        cert: identity.cert,
        minVersion: "TLSv1.2",
        ALPNProtocols: ["http/1.1"],
      },
      (socket) => {
        this.#sockets.add(socket);
        socket.once("close", () => this.#sockets.delete(socket));
        this.http().emit("connection", socket);
      },
    );
    // A bad handshake (port scanners, wrong pin on the client side) isn't the daemon's problem.
    server.on("tlsClientError", (_error, socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
    this.#server = server;
    const address = server.address();
    return { port: typeof address === "object" && address ? address.port : port };
  }

  async stop(): Promise<void> {
    const server = this.#server;
    if (!server) return;
    this.#server = undefined;
    for (const socket of this.#sockets) socket.destroy();
    this.#sockets.clear();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}
