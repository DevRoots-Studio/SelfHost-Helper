import { memorySnapshot } from "@selfhost/plugin-sdk";
import { describe, expect, it } from "vitest";
import { gemsOf, resolveRubyVersion } from "./rules/gems.js";
import { rubyDetector } from "./ruby-detector.js";

const detect = (files: Record<string, string>) => rubyDetector.detect(memorySnapshot(files));
const tcp = { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 };

const LOCK = `GEM
  remote: https://rubygems.org/
  specs:
    mustermann (3.0.3)
      ruby2_keywords (~> 0.0.1)
    puma (6.4.3)
      nio4r (~> 2.0)
    rack (3.1.8)
    sinatra (4.1.1)
      mustermann (~> 3.0)
      rack (>= 3.0.0, < 4)

PLATFORMS
  ruby
  x86_64-linux

DEPENDENCIES
  puma
  sinatra (~> 4.1)

RUBY VERSION
   ruby 3.3.6p108

BUNDLED WITH
   2.5.22
`;

describe("Gemfile and Gemfile.lock", () => {
  it("lists locked gems and the Gemfile's own, never platforms", () => {
    const gems = gemsOf({
      lockfile: LOCK,
      gemfile: `source "https://rubygems.org"\ngem 'rackup'\n`,
    });
    expect([...gems].sort()).toEqual(["mustermann", "puma", "rack", "rackup", "sinatra"]);
  });

  it("finds the Ruby version in order: .ruby-version, .tool-versions, Gemfile, lockfile", () => {
    expect(resolveRubyVersion({ rubyVersionFile: "ruby-3.3.4\n", lockfile: LOCK })).toEqual({
      version: "3.3.4",
      source: ".ruby-version",
    });
    expect(resolveRubyVersion({ toolVersions: "nodejs 22\nruby 3.4.1\n" })).toEqual({
      version: "3.4.1",
      source: ".tool-versions",
    });
    expect(resolveRubyVersion({ gemfile: `ruby "~> 3.3"\n`, lockfile: LOCK })).toEqual({
      version: "3.3",
      source: "Gemfile",
    });
    // An exact patch in the Gemfile: Bundler accepts no other.
    expect(resolveRubyVersion({ gemfile: `ruby "3.3.4"\n` })).toEqual({
      version: "3.3.4",
      source: "Gemfile",
      exact: "3.3.4",
    });
    expect(
      resolveRubyVersion({ gemfile: `ruby file: ".ruby-version"\n`, rubyVersionFile: "3.4.2" }),
    ).toEqual({ version: "3.4.2", source: ".ruby-version", exact: "3.4.2" });
    // ">= 3.1" doesn't pin anything: the lockfile, else the newest.
    expect(resolveRubyVersion({ gemfile: `ruby ">= 3.1"\n`, lockfile: LOCK })).toEqual({
      version: "3.3.6",
      source: "Gemfile.lock",
    });
    expect(resolveRubyVersion({})).toEqual({ version: "3.4", source: "default" });
  });
});

describe("ruby detector", () => {
  it("ignores folders with no Gemfile or Ruby entry script", async () => {
    expect(await detect({ "index.html": "<h1>hi</h1>" })).toBeNull();
    expect(await detect({ "package.json": "{}", "lib/tool.rb": "" })).toBeNull();
  });

  it("plans a classic Sinatra app", async () => {
    const detection = await detect({
      Gemfile: `source "https://rubygems.org"\ngem "sinatra"\ngem "puma"\n`,
      "Gemfile.lock": LOCK,
      "app.rb": `require "sinatra"\nget("/") { "hi" }\n`,
      ".env.example": "PORT=4567\nAPI_KEY=\n",
    });
    expect(detection).toMatchObject({ confidence: 0.9, specificity: 2, warnings: [] });
    expect(detection?.plan).toEqual({
      detector: "ruby",
      confidence: 0.9,
      runtime: { name: "ruby", version: "3.3.6", source: "managed" },
      packageManager: "bundler",
      install: [{ command: "bundle", args: ["install"] }],
      build: [],
      start: {
        command: "bundle",
        args: ["exec", "ruby", "app.rb", "-o", "${HOST}", "-p", "${PORT}"],
      },
      workdir: ".",
      ports: [{ name: "web", protocol: "http" }],
      env: [{ key: "API_KEY", required: true, secret: true }],
      healthCheck: tcp,
      notes: detection?.explanation,
    });
  });

  it("runs a Rack app with Puma, or rackup without it", async () => {
    const withPuma = await detect({ Gemfile: `gem "roda"\ngem "puma"\n`, "config.ru": "run App" });
    expect(withPuma?.explanation[0]).toBe("This is a Roda app.");
    expect(withPuma?.plan.start).toEqual({
      command: "bundle",
      args: ["exec", "puma", "--bind", "tcp://${HOST}:${PORT}", "config.ru"],
    });
    const plain = await detect({
      Gemfile: `gem "rack"\n`,
      "config.ru": "run ->(e) { [200, {}, []] }",
    });
    expect(plain?.plan.start).toEqual({
      command: "bundle",
      args: ["exec", "rackup", "--host", "${HOST}", "--port", "${PORT}", "config.ru"],
    });
    expect(plain?.warnings).toEqual([
      "Rack 3 apps need the rackup gem in the Gemfile to start this way.",
      "Add a web server gem (puma, or webrick) to the Gemfile if it doesn't start.",
      "There's no Gemfile.lock, so installs may pick newer gem versions.",
    ]);
  });

  it("plans Rails in development mode, preparing its database", async () => {
    const detection = await detect({
      Gemfile: `ruby "3.3.4"\ngem "rails", "~> 8.0"\n`,
      "config/application.rb": "module Blog; class Application < Rails::Application; end; end",
      "config/database.yml": "development:\n  adapter: sqlite3\n",
    });
    expect(detection?.plan).toMatchObject({
      runtime: { name: "ruby", version: "3.3.4", source: "managed" },
      build: [{ command: "bundle", args: ["exec", "rails", "db:prepare"] }],
      start: {
        command: "bundle",
        args: ["exec", "rails", "server", "-b", "${HOST}", "-p", "${PORT}"],
      },
      env: [{ key: "RAILS_ENV", default: "development", required: false, secret: false }],
    });
    expect(detection?.warnings).toContain(
      "The Gemfile asks for exactly Ruby 3.3.4. If Bundler refuses the one here, run it in Docker, which uses that exact version.",
    );
  });

  it("builds a Jekyll site into _site", async () => {
    const detection = await detect({
      Gemfile: `gem "jekyll", "~> 4.3"\n`,
      "Gemfile.lock": "GEM\n  specs:\n    jekyll (4.3.4)\n",
      "_config.yml": "title: Blog\n",
    });
    expect(detection?.plan).toMatchObject({
      build: [{ command: "bundle", args: ["exec", "jekyll", "build"] }],
      staticOutput: "_site",
      ports: [],
    });
    expect(detection?.plan.start).toBeUndefined();
    expect(detection?.plan.healthCheck).toBeUndefined();
  });

  it("runs a script without a Gemfile, and says when Ruby can't be downloaded", async () => {
    const detection = await detect({ "server.rb": "require 'socket'", ".ruby-version": "3.1.4" });
    expect(detection).toMatchObject({ confidence: 0.5 });
    expect(detection?.plan).toMatchObject({
      install: [],
      start: { command: "ruby", args: ["server.rb"] },
      runtime: { version: "3.1.4" },
    });
    expect(detection?.plan.packageManager).toBeUndefined();
    expect(detection?.warnings).toEqual([
      "Ruby 3.1 can't be downloaded here (only 3.4 and 3.3). It runs on a Ruby 3.1 already on this computer, or in Docker.",
      "Make sure the app listens on the port in the PORT setting.",
    ]);
  });
});
