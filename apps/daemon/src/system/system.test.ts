import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { createDaemonClient } from "@selfhost/client-sdk";
import { API_VERSION, HelloOutputSchema } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDaemonApp, listen } from "../bootstrap.js";

describe("system.hello (over HTTP)", () => {
  let app: NestFastifyApplication;
  let url: string;

  beforeAll(async () => {
    app = await createDaemonApp();
    url = await listen(app, { kind: "tcp", host: "127.0.0.1", port: 0 });
  });

  afterAll(async () => {
    await app.close();
  });

  it("answers the compatibility handshake through the typed client", async () => {
    const client = createDaemonClient({ url });
    const hello = await client.system.hello();
    expect(HelloOutputSchema.parse(hello).product).toBe("selfhost-helper");
    expect(hello.apiVersion).toEqual(API_VERSION);
  });
});
