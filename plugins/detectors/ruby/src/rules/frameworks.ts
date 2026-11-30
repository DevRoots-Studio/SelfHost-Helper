import type { PlanEnvVar, Step } from "@selfhost/domain";
import { HOST_PLACEHOLDER as HOST, PORT_PLACEHOLDER as PORT } from "@selfhost/plugin-sdk";

export interface RubyContext {
  files: ReadonlySet<string>;
  gems: ReadonlySet<string>;
  /** Commands run through `bundle exec` when the app has a Gemfile. */
  bundled: boolean;
  read(file: string): Promise<string | undefined>;
}

export interface FrameworkPlan {
  /** "a Rails app" */
  what: string;
  start?: Step;
  build?: Step[];
  /** Built into this folder and served as a website (Jekyll). */
  staticOutput?: string;
  env?: PlanEnvVar[];
  warnings?: string[];
}

export interface Framework {
  id: string;
  matches(ctx: RubyContext): boolean;
  plan(ctx: RubyContext): Promise<FrameworkPlan>;
}

/** `bundle exec <command>` with a Gemfile; the command itself without one. */
export function exec(ctx: RubyContext, command: string, args: string[]): Step {
  return ctx.bundled ? { command: "bundle", args: ["exec", command, ...args] } : { command, args };
}

const SERVERS = ["puma", "webrick", "thin", "falcon", "unicorn"];
const hasServer = (ctx: RubyContext) => SERVERS.some((s) => ctx.gems.has(s));
const noServer = "Add a web server gem (puma, or webrick) to the Gemfile if it doesn't start.";

/** Where scripts usually start, in order of preference. */
const ENTRY_FILES = ["app.rb", "main.rb", "server.rb", "web.rb", "application.rb"];

/** Most specific first: Rails, then Jekyll, then a Rack app, then classic Sinatra and plain Ruby. */
export const FRAMEWORKS: readonly Framework[] = [
  {
    id: "rails",
    matches: (ctx) =>
      (ctx.gems.has("rails") || ctx.gems.has("railties")) && ctx.files.has("config/application.rb"),
    plan(ctx) {
      return Promise.resolve({
        what: "a Rails app",
        build: ctx.files.has("config/database.yml") ? [exec(ctx, "rails", ["db:prepare"])] : [],
        start: exec(ctx, "rails", ["server", "-b", HOST, "-p", PORT]),
        env: [
          {
            key: "RAILS_ENV",
            required: false,
            default: "development",
            secret: false,
            description:
              "production needs SECRET_KEY_BASE (or the master key) and precompiled assets",
          },
        ],
        warnings: [
          "It runs in Rails' development mode, which works without secrets. Set RAILS_ENV to production (with SECRET_KEY_BASE) for real use.",
        ],
      });
    },
  },
  {
    id: "jekyll",
    matches: (ctx) => ctx.gems.has("jekyll") && ctx.files.has("_config.yml"),
    plan(ctx) {
      return Promise.resolve({
        what: "a Jekyll site",
        build: [exec(ctx, "jekyll", ["build"])],
        staticOutput: "_site",
      });
    },
  },
  {
    id: "rack",
    matches: (ctx) => ctx.files.has("config.ru"),
    plan(ctx) {
      const what = ctx.gems.has("sinatra")
        ? "a Sinatra app"
        : ctx.gems.has("roda")
          ? "a Roda app"
          : ctx.gems.has("hanami")
            ? "a Hanami app"
            : "a Rack app";
      if (ctx.gems.has("puma")) {
        return Promise.resolve({
          what,
          start: exec(ctx, "puma", ["--bind", `tcp://${HOST}:${PORT}`, "config.ru"]),
        });
      }
      return Promise.resolve({
        what,
        start: exec(ctx, "rackup", ["--host", HOST, "--port", PORT, "config.ru"]),
        warnings: [
          ...(ctx.gems.has("rackup") || !ctx.bundled
            ? []
            : ["Rack 3 apps need the rackup gem in the Gemfile to start this way."]),
          ...(hasServer(ctx) ? [] : [noServer]),
        ],
      });
    },
  },
  {
    // Classic Sinatra: `require "sinatra"` and routes in one file, which serves itself.
    id: "sinatra",
    matches: (ctx) => ctx.gems.has("sinatra"),
    async plan(ctx) {
      for (const file of ENTRY_FILES.filter((f) => ctx.files.has(f))) {
        const text = (await ctx.read(file)) ?? "";
        if (/require\s*\(?\s*["']sinatra["']/.test(text)) {
          return {
            what: "a Sinatra app",
            start: exec(ctx, "ruby", [file, "-o", HOST, "-p", PORT]),
            warnings: hasServer(ctx) ? [] : [noServer],
          };
        }
      }
      return {
        what: "a Sinatra app",
        warnings: ["Couldn't find the file that starts it. Set the start command by hand."],
      };
    },
  },
];

/** A plain script: `ruby app.rb`, given the port in PORT. */
export function genericStart(ctx: RubyContext): Step | undefined {
  const file = ENTRY_FILES.find((f) => ctx.files.has(f));
  return file ? exec(ctx, "ruby", [file]) : undefined;
}
