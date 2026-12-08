import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  downloadEngine,
  engineFileName,
  fetchLatestEngine,
  isNewer,
  platformKey,
  readEngineManifest,
  signEngineManifest,
  type EngineManifest,
} from "./engine-release.js";

const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-engine-release-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const exe = Buffer.from("#!/bin/sh\necho 1.2.0\n");
const manifest: EngineManifest = {
  format: 1,
  version: "1.2.0",
  files: {
    "linux-x64": {
      name: engineFileName("1.2.0", "linux-x64"),
      sha256: crypto.createHash("sha256").update(exe).digest("hex"),
      size: exe.length,
    },
  },
};
const bytes = Buffer.from(JSON.stringify(manifest));

describe("engine releases", () => {
  it("names files per OS and architecture", () => {
    expect(platformKey("win32", "x64")).toBe("windows-x64");
    expect(platformKey("darwin", "arm64")).toBe("macos-arm64");
    expect(engineFileName("1.1.0", "windows-x64")).toBe("selfhost-1.1.0-windows-x64.exe");
    expect(engineFileName("1.1.0", "linux-x64")).toBe("selfhost-1.1.0-linux-x64");
  });

  it("reads a manifest only with the release key's signature", () => {
    const signature = signEngineManifest(bytes, privatePem);
    expect(readEngineManifest(bytes, signature, publicPem).version).toBe("1.2.0");
    const changed = Buffer.from(bytes.toString().replace("1.2.0", "9.9.9"));
    expect(() => readEngineManifest(changed, signature, publicPem)).toThrow(/isn't signed/);
    const other = crypto.generateKeyPairSync("ed25519").publicKey;
    const otherPem = other.export({ type: "spki", format: "pem" }).toString();
    expect(() => readEngineManifest(bytes, signature, otherPem)).toThrow(/isn't signed/);
  });

  it("compares versions", () => {
    expect(isNewer("1.2.0", "1.1.9")).toBe(true);
    expect(isNewer("1.10.0", "1.9.0")).toBe(true);
    expect(isNewer("1.1.0", "1.1.0")).toBe(false);
    expect(isNewer("1.1.0", "1.1.0-dev")).toBe(true);
    expect(isNewer("1.1.0-dev", "1.1.0")).toBe(false);
    expect(isNewer("1.0.9", "1.1.0")).toBe(false);
  });

  it("downloads the engine and checks it against the list", async () => {
    const served: Record<string, Buffer> = {
      "/engine.json": bytes,
      "/engine.json.sig": Buffer.from(signEngineManifest(bytes, privatePem)),
      [`/${manifest.files["linux-x64"]!.name}`]: exe,
      "/bad": Buffer.from("not the engine"),
    };
    const server = http.createServer((req, res) => {
      const body = served[req.url ?? ""];
      res.statusCode = body ? 200 : 404;
      res.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const latest = await fetchLatestEngine(publicPem, base);
      const file = path.join(tmp, "selfhost");
      await downloadEngine(latest, file, { key: "linux-x64", base });
      expect(fs.readFileSync(file)).toEqual(exe);
      const tampered = {
        ...latest,
        files: { "linux-x64": { ...latest.files["linux-x64"]!, name: "bad" } },
      };
      await expect(
        downloadEngine(tampered, path.join(tmp, "bad"), { key: "linux-x64", base }),
      ).rejects.toThrow(/doesn't match/);
      await expect(downloadEngine(latest, file, { key: "plan9-x64", base })).rejects.toThrow(
        /no engine for plan9-x64/,
      );
    } finally {
      server.close();
    }
  });
});
