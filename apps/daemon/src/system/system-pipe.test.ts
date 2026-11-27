import os from "node:os";
import path from "node:path";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createLocalDaemonClient } from "@selfhost/client-sdk/node";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDaemonApp, listen } from "../bootstrap.js";

const unique = `selfhost-test-${process.pid}-${Date.now()}`;
const pipePath =
  process.platform === "win32"
    ? `\\\\.\\pipe\\${unique}`
    : path.join(os.tmpdir(), `${unique}.sock`);

describe("system.hello (over the local pipe/socket)", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createDaemonApp();
    await listen(app, { kind: "pipe", path: pipePath });
  });

  afterAll(async () => {
    await app.close();
  });

  it("is reachable through the client SDK's pipe transport", async () => {
    const hello = await createLocalDaemonClient(pipePath).system.hello();
    expect(hello.product).toBe("selfhost-helper");
    expect(hello.platform.os).toBe(process.platform);
  });
});
