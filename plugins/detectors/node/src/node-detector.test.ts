import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { nodeDetector } from "./node-detector.js";

const pkg = (manifest: object) => JSON.stringify(manifest);
const detect = (files: Record<string, string>) => nodeDetector.detect(memorySnapshot(files));

describe("node detector", () => {
  it("ignores folders without package.json, or with an unreadable one", async () => {
    expect(await detect({ "index.html": "<h1>hi</h1>" })).toBeNull();
    expect(await detect({ "package.json": "{ nope" })).toBeNull();
  });

  it("runs a chat bot in the background, with no port; one with a web framework keeps it", async () => {
    const bot = await detect({
      "package.json": pkg({
        scripts: { start: "node bot.js" },
        dependencies: { "discord.js": "14.0.0" },
      }),
      "bot.js": "",
    });
    expect(bot!.plan.ports).toEqual([]);
    expect(bot!.plan.healthCheck).toBeUndefined();
    expect(bot!.explanation.join(" ")).toMatch(/It's a bot/);
    const withWeb = await detect({
      "package.json": pkg({
        scripts: { start: "node server.js" },
        dependencies: { express: "5.0.0", telegraf: "4.0.0" },
      }),
    });
    expect(withWeb!.plan.ports).toHaveLength(1);
  });

  it("plans a Next.js app installed with pnpm", async () => {
    const detection = await detect({
      "package.json": pkg({
        packageManager: "pnpm@9.12.0",
        scripts: { build: "next build", start: "next start" },
        dependencies: { next: "15.0.0", react: "19.0.0" },
        engines: { node: ">=20 <25" },
      }),
      "pnpm-lock.yaml": "",
      ".env.example":
        "# Public site URL\nNEXT_PUBLIC_SITE_URL=http://localhost:3000\nPORT=3000\nAUTH_SECRET=\n",
    });
    expect(detection).toMatchObject({ confidence: 0.95, specificity: 2, warnings: [] });
    expect(detection?.plan).toEqual({
      detector: "node",
      confidence: 0.95,
      runtime: { name: "node", version: "24", source: "managed" },
      packageManager: "pnpm@9.12.0",
      install: [{ command: "pnpm", args: ["install", "--frozen-lockfile"] }],
      build: [{ command: "pnpm", args: ["run", "build"] }],
      start: { command: "pnpm", args: ["run", "start"] },
      workdir: ".",
      ports: [{ name: "web", target: 3000, protocol: "http" }],
      env: [
        {
          key: "NEXT_PUBLIC_SITE_URL",
          required: false,
          secret: false,
          default: "http://localhost:3000",
          description: "Public site URL",
        },
        { key: "AUTH_SECRET", required: true, secret: true },
      ],
      healthCheck: { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 },
      notes: detection?.explanation,
    });
    expect(detection?.explanation).toEqual([
      "This is a Next.js website.",
      "It's installed with pnpm (from pnpm-lock.yaml).",
      "It runs on Node 24 (from package.json engines).",
      "It starts with: pnpm run start",
    ]);
  });

  it("serves a statically exported Next.js site as files", async () => {
    const detection = await detect({
      "package.json": pkg({ scripts: { build: "next build" }, dependencies: { next: "15.0.0" } }),
      "package-lock.json": "{}",
      "next.config.mjs": "export default { output: 'export' };",
    });
    expect(detection?.plan).toMatchObject({ staticOutput: "out", ports: [] });
    expect(detection?.plan.start).toBeUndefined();
    expect(detection?.plan.healthCheck).toBeUndefined();
    expect(detection?.plan.install).toEqual([{ command: "npm", args: ["ci"] }]);
  });

  it("builds a Vite SPA into static files", async () => {
    const detection = await detect({
      "package.json": pkg({
        scripts: { dev: "vite", build: "vite build" },
        devDependencies: { vite: "7.0.0" },
      }),
      "yarn.lock": "",
      ".nvmrc": "v22.11.0\n",
    });
    expect(detection?.plan).toMatchObject({
      staticOutput: "dist",
      build: [{ command: "yarn", args: ["run", "build"] }],
      runtime: { version: "22.11.0" },
    });
    expect(detection?.explanation).toContain(
      'After the build, the files in "dist" are served as a website.',
    );
  });

  it("prefers the meta-framework over the tools it uses", async () => {
    const detection = await detect({
      "package.json": pkg({
        scripts: { build: "astro build" },
        dependencies: { astro: "5.0.0", "@astrojs/node": "9.0.0", vite: "7.0.0" },
      }),
    });
    expect(detection?.plan).toMatchObject({
      start: { command: "node", args: ["dist/server/entry.mjs"] },
      ports: [{ name: "web", target: 4321, protocol: "http" }],
    });
  });

  it("runs an Express server and warns about a missing lockfile", async () => {
    const detection = await detect({
      "package.json": pkg({ main: "src/server.js", dependencies: { express: "5.0.0" } }),
      "src/server.js": "",
    });
    expect(detection).toMatchObject({ confidence: 0.95, specificity: 2 });
    expect(detection?.plan.start).toEqual({ command: "node", args: ["src/server.js"] });
    expect(detection?.plan.install).toEqual([{ command: "npm", args: ["install"] }]);
    // No version asked for: the current LTS, but any supported LTS will do.
    expect(detection?.plan.runtime).toEqual({
      name: "node",
      version: "26",
      source: "managed",
      flexible: true,
    });
    expect(detection?.warnings).toEqual([
      "There's no lockfile, so installs may pick newer package versions.",
    ]);
  });

  it("uses start:prod for NestJS", async () => {
    const detection = await detect({
      "package.json": pkg({
        scripts: { build: "nest build", "start:prod": "node dist/main" },
        dependencies: { "@nestjs/core": "11.0.0" },
      }),
      "package-lock.json": "{}",
    });
    expect(detection?.plan.start).toEqual({ command: "npm", args: ["run", "start:prod"] });
  });

  it("warns when SvelteKit can't run as a server", async () => {
    const detection = await detect({
      "package.json": pkg({
        scripts: { build: "vite build" },
        devDependencies: { "@sveltejs/kit": "2.0.0", "@sveltejs/adapter-auto": "3.0.0" },
      }),
    });
    expect(detection?.warnings[0]).toMatch(/adapter-node/);
  });

  it("falls back to a generic Node app, with low confidence if it can't be started", async () => {
    const plain = await detect({
      "package.json": pkg({ scripts: { start: "node bot.js" } }),
      "package-lock.json": "{}",
    });
    expect(plain).toMatchObject({ confidence: 0.8, specificity: 1 });
    expect(plain?.plan.start).toEqual({ command: "npm", args: ["run", "start"] });

    const unknown = await detect({
      "package.json": pkg({ name: "lib" }),
      "package-lock.json": "{}",
    });
    expect(unknown?.confidence).toBe(0.3);
    expect(unknown?.plan.start).toBeUndefined();
    expect(unknown?.warnings[0]).toMatch(/start/);
  });

  it("flags monorepos", async () => {
    const detection = await detect({
      "package.json": pkg({ workspaces: ["apps/*"], scripts: { start: "node a.js" } }),
      "package-lock.json": "{}",
    });
    expect(detection?.warnings).toContain(
      "This looks like a monorepo; it's treated as one app for now.",
    );
  });
});
