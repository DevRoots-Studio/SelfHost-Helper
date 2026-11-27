import type { Step } from "@selfhost/domain";
import { runScript, type PackageManager } from "./package-manager.js";

export interface PackageJson {
  name?: string;
  main?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  engines?: { node?: string };
  packageManager?: string;
  workspaces?: unknown;
}

export interface FrameworkContext {
  pm: PackageManager;
  scripts: Readonly<Record<string, string>>;
  deps: ReadonlySet<string>;
  files: ReadonlySet<string>;
  main?: string;
  /** Text of the framework's config file, when one was read (e.g. next.config.mjs). */
  config?: string;
}

export interface FrameworkPlan {
  build: Step[];
  /** Absent for static output. */
  start?: Step;
  staticOutput?: string;
  /** Port the framework listens on by default (it also honours $PORT). */
  port?: number;
  /** Plain-language description: "a Next.js website". */
  what: string;
  warnings?: string[];
}

export interface Framework {
  id: string;
  /** Config files worth reading for this framework. */
  configFiles?: readonly string[];
  matches(ctx: FrameworkContext): boolean;
  plan(ctx: FrameworkContext): FrameworkPlan;
}

const node = (...args: string[]): Step => ({ command: "node", args });
const buildSteps = (ctx: FrameworkContext): Step[] =>
  ctx.scripts.build ? [runScript(ctx.pm, "build")] : [];
const scriptOr = (ctx: FrameworkContext, script: string, fallback: Step): Step =>
  ctx.scripts[script] ? runScript(ctx.pm, script) : fallback;
const noBuildWarning = (ctx: FrameworkContext, what: string) =>
  ctx.scripts.build
    ? []
    : [`There's no "build" script, so ${what} may not be built before it runs.`];

/** Ordered: the first match wins, so meta-frameworks come before the tools they use (e.g. Vite). */
export const FRAMEWORKS: readonly Framework[] = [
  {
    id: "nextjs",
    configFiles: ["next.config.js", "next.config.mjs", "next.config.ts"],
    matches: (ctx) => ctx.deps.has("next"),
    plan: (ctx) => {
      if (ctx.config && /output\s*:\s*["']export["']/.test(ctx.config)) {
        return { what: "a static Next.js website", build: buildSteps(ctx), staticOutput: "out" };
      }
      return {
        what: "a Next.js website",
        build: buildSteps(ctx),
        start: scriptOr(ctx, "start", node("node_modules/next/dist/bin/next", "start")),
        port: 3000,
        warnings: noBuildWarning(ctx, "the site"),
      };
    },
  },
  {
    id: "nuxt",
    matches: (ctx) => ctx.deps.has("nuxt"),
    plan: (ctx) => ({
      what: "a Nuxt website",
      build: buildSteps(ctx),
      start: node(".output/server/index.mjs"),
      port: 3000,
      warnings: noBuildWarning(ctx, "the site"),
    }),
  },
  {
    id: "remix",
    matches: (ctx) => ctx.deps.has("@remix-run/serve") || ctx.deps.has("@remix-run/dev"),
    plan: (ctx) => ({
      what: "a Remix website",
      build: buildSteps(ctx),
      start: scriptOr(
        ctx,
        "start",
        node("node_modules/@remix-run/serve/dist/cli.js", "build/index.js"),
      ),
      port: 3000,
    }),
  },
  {
    id: "react-router",
    matches: (ctx) => ctx.deps.has("@react-router/dev"),
    plan: (ctx) =>
      ctx.deps.has("@react-router/serve") || ctx.scripts.start
        ? {
            what: "a React Router website",
            build: buildSteps(ctx),
            start: scriptOr(
              ctx,
              "start",
              node("node_modules/@react-router/serve/bin.js", "build/server/index.js"),
            ),
            port: 3000,
          }
        : {
            what: "a static React Router website",
            build: buildSteps(ctx),
            staticOutput: "build/client",
          },
  },
  {
    id: "sveltekit",
    matches: (ctx) => ctx.deps.has("@sveltejs/kit"),
    plan: (ctx) => {
      if (ctx.deps.has("@sveltejs/adapter-static")) {
        return {
          what: "a static SvelteKit website",
          build: buildSteps(ctx),
          staticOutput: "build",
        };
      }
      return {
        what: "a SvelteKit website",
        build: buildSteps(ctx),
        start: node("build"),
        port: 3000,
        warnings: ctx.deps.has("@sveltejs/adapter-node")
          ? []
          : [
              "SvelteKit needs @sveltejs/adapter-node to run as a server here; with another adapter the start step will fail.",
            ],
      };
    },
  },
  {
    id: "astro",
    matches: (ctx) => ctx.deps.has("astro"),
    plan: (ctx) =>
      ctx.deps.has("@astrojs/node")
        ? {
            what: "an Astro website",
            build: buildSteps(ctx),
            start: node("dist/server/entry.mjs"),
            port: 4321,
          }
        : { what: "a static Astro website", build: buildSteps(ctx), staticOutput: "dist" },
  },
  {
    id: "nestjs",
    matches: (ctx) => ctx.deps.has("@nestjs/core"),
    plan: (ctx) => ({
      what: "a NestJS API",
      build: buildSteps(ctx),
      start: scriptOr(ctx, "start:prod", node("dist/main")),
      port: 3000,
    }),
  },
  {
    id: "create-react-app",
    matches: (ctx) => ctx.deps.has("react-scripts"),
    plan: (ctx) => ({ what: "a React website", build: buildSteps(ctx), staticOutput: "build" }),
  },
  {
    id: "vite",
    matches: (ctx) => ctx.deps.has("vite"),
    plan: (ctx) => ({
      what: "a Vite website",
      build: buildSteps(ctx),
      staticOutput: "dist",
      warnings: noBuildWarning(ctx, "the site"),
    }),
  },
  {
    id: "node-server",
    matches: (ctx) =>
      ["express", "fastify", "koa", "hono", "@hapi/hapi", "@adonisjs/core"].some((d) =>
        ctx.deps.has(d),
      ),
    plan: (ctx) => {
      const start = genericStart(ctx);
      return {
        what: "a Node.js web server",
        build: buildSteps(ctx),
        ...(start && { start }),
        port: 3000,
        warnings: start ? [] : ['Couldn\'t find how to start it. Add a "start" script.'],
      };
    },
  },
];

const ENTRY_FILES = ["server.js", "server.mjs", "index.js", "index.mjs", "app.js", "main.js"];

/** `start` script, then `main`, then a conventional entry file. */
export function genericStart(ctx: FrameworkContext): Step | undefined {
  if (ctx.scripts.start) return runScript(ctx.pm, "start");
  if (ctx.main && ctx.files.has(ctx.main.replace(/^\.\//, ""))) return node(ctx.main);
  const entry = ENTRY_FILES.find((f) => ctx.files.has(f));
  return entry ? node(entry) : undefined;
}
