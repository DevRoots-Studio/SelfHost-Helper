import "reflect-metadata";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { AppModule } from "../app.module.js";
import { RemoteAccessService } from "../modules/remote-access/remote-access.service.js";
import { checkSubdomainRoute } from "../modules/remote-access/subdomain-routing.js";
import type { DaemonConfig } from "./config.js";
import { EngineAlreadyRunningError, acquireDataDirLock, isListening } from "./instance-lock.js";
import type { ListenAddress } from "./listen-address.js";

export async function createDaemonApp(config: DaemonConfig): Promise<NestFastifyApplication> {
  // Before the database is opened: one daemon per data dir (03-daemon, startup step 1).
  const release = acquireDataDirLock(config.dataDir);
  try {
    const app = await NestFactory.create<NestFastifyApplication>(
      AppModule.forRoot(config),
      // Close open connections on shutdown: event streams never end by themselves, and a
      // graceful close (SIGTERM) would otherwise wait for every connected client forever.
      new FastifyAdapter({ forceCloseConnections: true }),
      // rawBody: webhooks check their signature over the exact bytes received.
      { logger: ["error", "warn", "log"], rawBody: true },
    );
    app.enableShutdownHooks();
    // Enforce purpose-built subdomain boundaries on network requests (ADR-0060).
    const defaultTransport = config.listen.kind === "pipe" ? "local" : "network";
    const remoteAccess = app.get(RemoteAccessService);
    app
      .getHttpAdapter()
      .getInstance()
      .addHook("onRequest", async (request, reply) => {
        const transport = (request.raw.socket as { encrypted?: boolean } | undefined)?.encrypted
          ? "network"
          : defaultTransport;
        const decision = checkSubdomainRoute({
          transport,
          host: request.headers.host,
          method: request.method,
          url: request.url,
          subdomains: remoteAccess.activeSubdomains(),
        });
        if (!decision.allow) {
          return reply.status(decision.status).send({ message: decision.message });
        }
      });
    const close = app.close.bind(app);
    app.close = async () => {
      try {
        await close();
      } finally {
        release();
      }
    };
    return app;
  } catch (error) {
    release();
    throw error;
  }
}

/** Start the local listener, then remote access if the owner turned it on (startup step 7). */
export async function listen(app: NestFastifyApplication, address: ListenAddress): Promise<string> {
  const where = await listenLocal(app, address);
  await app.get(RemoteAccessService).resume();
  return where;
}

async function listenLocal(app: NestFastifyApplication, address: ListenAddress): Promise<string> {
  if (address.kind === "tcp") {
    await app.listen(address.port, address.host);
    return await app.getUrl();
  }
  if (process.platform === "win32") {
    // Named pipes vanish with their owner; a live one makes listen fail with EADDRINUSE.
    if (process.versions.bun) await listenPipeThroughNet(app, address.path);
    else await app.listen({ path: address.path });
    return address.path;
  }
  if (fs.existsSync(address.path)) {
    // Never take over a socket another daemon is still serving; only clear a crashed one's.
    if (await isListening(address.path)) {
      throw new EngineAlreadyRunningError(`Another daemon is already listening on ${address.path}`);
    }
    fs.rmSync(address.path);
  }
  await listenOwnerOnly(app, address.path);
  return address.path;
}

/**
 * The single-file engine (Bun, ADR-0059) on Windows: Bun's HTTP server can't listen on a named
 * pipe, but a `net` server can, and hands each connection to the HTTP server. Closing the app
 * closes the pipe and its connections first (event streams never end by themselves).
 */
async function listenPipeThroughNet(app: NestFastifyApplication, pipePath: string): Promise<void> {
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  const http = app.getHttpServer();
  const sockets = new Set<net.Socket>();
  const pipe = net.createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    http.emit("connection", socket);
  });
  await new Promise<void>((resolve, reject) => {
    pipe.once("error", reject);
    pipe.listen(pipePath, () => {
      pipe.off("error", reject);
      resolve();
    });
  });
  const close = app.close.bind(app);
  app.close = async () => {
    pipe.close();
    for (const socket of sockets) socket.destroy();
    await close();
  };
}

/**
 * Listen on a unix socket only this user can connect to, with no moment where anyone else could.
 * The socket is bound inside a fresh owner-only folder next to its path, made owner-only, then
 * moved into place. (Not by narrowing the umask while listening: that is process-wide, and every
 * process spawned meanwhile, such as the startup tool checks, would inherit it.)
 */
async function listenOwnerOnly(app: NestFastifyApplication, socketPath: string): Promise<void> {
  const dir = fs.mkdtempSync(path.join(path.dirname(socketPath), ".sh-")); // created 0700
  const bound = path.join(dir, "s");
  try {
    await app.listen({ path: bound });
    fs.chmodSync(bound, 0o600);
    fs.renameSync(bound, socketPath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // The listener only removes the path it was bound to; remove the moved socket on close, unless
  // it has since been replaced.
  const { ino } = fs.statSync(socketPath);
  app.getHttpServer().once("close", () => {
    try {
      if (fs.statSync(socketPath).ino === ino) fs.rmSync(socketPath);
    } catch {
      // already gone
    }
  });
}
