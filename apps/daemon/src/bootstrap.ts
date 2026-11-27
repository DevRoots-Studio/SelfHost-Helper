import "reflect-metadata";
import fs from "node:fs";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { AppModule } from "./app.module.js";
import type { DaemonConfig } from "./config.js";
import type { ListenAddress } from "./listen-address.js";

export async function createDaemonApp(config: DaemonConfig): Promise<NestFastifyApplication> {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.forRoot(config),
    new FastifyAdapter(),
    {
      logger: ["error", "warn", "log"],
    },
  );
  app.enableShutdownHooks();
  return app;
}

export async function listen(app: NestFastifyApplication, address: ListenAddress): Promise<string> {
  if (address.kind === "tcp") {
    await app.listen(address.port, address.host);
    return await app.getUrl();
  }
  // A stale unix socket from a crashed daemon blocks binding; named pipes clean up themselves.
  if (process.platform !== "win32" && fs.existsSync(address.path)) fs.rmSync(address.path);
  await app.listen({ path: address.path });
  if (process.platform !== "win32") fs.chmodSync(address.path, 0o600);
  return address.path;
}
