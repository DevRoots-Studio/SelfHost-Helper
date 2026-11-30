import type { Plan, PlanEnvVar } from "@selfhost/domain";
import {
  ENV_EXAMPLE_FILES,
  parseEnvExample,
  usesPlaceholders,
  type Detection,
  type Detector,
  type SourceSnapshot,
} from "@selfhost/plugin-sdk";
import {
  FRAMEWORKS,
  genericStart,
  type FrameworkPlan,
  type RubyContext,
} from "./rules/frameworks.js";
import { SUPPORTED_RUBIES, gemsOf, resolveRubyVersion } from "./rules/gems.js";

/** Settings the daemon provides itself; never ask the user for them. */
const MANAGED_ENV = new Set(["PORT", "HOST", "RAILS_LOG_TO_STDOUT"]);
const SCRIPTS = ["app.rb", "main.rb", "server.rb", "config.ru"];

/**
 * Ruby apps (09-detection-pipeline, ADR-0043): gems installed with Bundler into the app's
 * `vendor/bundle`; the Ruby version from `.ruby-version`, `.tool-versions`, the Gemfile or
 * Gemfile.lock; presets for Rails, Jekyll, Rack apps (Sinatra, Roda, Hanami) and classic Sinatra.
 */
export const rubyDetector: Detector = {
  id: "ruby",
  ecosystems: ["ruby"],

  async detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    const files = new Set(snapshot.files);
    const bundled = files.has("Gemfile");
    if (!bundled && !SCRIPTS.some((f) => files.has(f))) return null;

    const gemfile = bundled ? await snapshot.readText("Gemfile") : undefined;
    const lockfile = files.has("Gemfile.lock")
      ? await snapshot.readText("Gemfile.lock")
      : undefined;
    const gems = gemsOf({
      ...(gemfile !== undefined && { gemfile }),
      ...(lockfile !== undefined && { lockfile }),
    });
    const ctx: RubyContext = { files, gems, bundled, read: (f) => snapshot.readText(f) };
    const framework = FRAMEWORKS.find((f) => f.matches(ctx));
    const generic = genericStart(ctx);
    const fw: FrameworkPlan = framework
      ? await framework.plan(ctx)
      : {
          what: "a Ruby app",
          ...(generic && { start: generic }),
          warnings: generic
            ? []
            : ["Couldn't find how to start it. Add an app.rb, or set the start command by hand."],
        };

    const ruby = resolveRubyVersion({
      rubyVersionFile: await snapshot.readText(".ruby-version"),
      toolVersions: await snapshot.readText(".tool-versions"),
      gemfile,
      lockfile,
    });
    const minor = /^\d+\.\d+/.exec(ruby.version)?.[0] ?? ruby.version;

    const explanation = [
      `This is ${fw.what}.`,
      bundled
        ? `Its gems are installed with Bundler into a vendor/bundle folder inside the app.`
        : "",
      ruby.source === "default"
        ? `It runs on Ruby ${ruby.version} (the app doesn't ask for a version).`
        : `It runs on Ruby ${ruby.version} (from ${ruby.source}).`,
      fw.staticOutput
        ? `After the build, the files in "${fw.staticOutput}" are served as a website.`
        : fw.start
          ? `It starts with: ${[fw.start.command, ...fw.start.args].join(" ")}`
          : "",
    ].filter(Boolean);

    const warnings = [...(fw.warnings ?? [])];
    if (bundled && lockfile === undefined) {
      warnings.push("There's no Gemfile.lock, so installs may pick newer gem versions.");
    }
    if (!(SUPPORTED_RUBIES as readonly string[]).includes(minor)) {
      warnings.push(
        `Ruby ${minor} can't be downloaded here (only ${SUPPORTED_RUBIES.join(" and ")}). It runs on a Ruby ${minor} already on this computer, or in Docker.`,
      );
    } else if (ruby.exact) {
      warnings.push(
        `The Gemfile asks for exactly Ruby ${ruby.exact}. If Bundler refuses the one here, run it in Docker, which uses that exact version.`,
      );
    }
    if (fw.start && !fw.staticOutput && !usesPlaceholders(fw.start.args)) {
      warnings.push("Make sure the app listens on the port in the PORT setting.");
    }

    const runnable = fw.start !== undefined || fw.staticOutput !== undefined;
    const plan: Plan = {
      detector: "ruby",
      confidence: 0,
      runtime: {
        name: "ruby",
        version: ruby.version,
        source: "managed",
        ...(ruby.source === "default" && { flexible: true }),
      },
      ...(bundled && { packageManager: "bundler" }),
      install: bundled ? [{ command: "bundle", args: ["install"] }] : [],
      build: fw.build ?? [],
      ...(fw.start && !fw.staticOutput && { start: fw.start }),
      ...(fw.staticOutput && { staticOutput: fw.staticOutput }),
      workdir: ".",
      ports: fw.staticOutput ? [] : [{ name: "web", protocol: "http" }],
      env: [...(fw.env ?? []), ...(await envFromExamples(snapshot, files, fw.env ?? []))],
      ...(fw.start &&
        !fw.staticOutput && {
          healthCheck: { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 },
        }),
      notes: explanation,
    };
    // Below Node at equal footing: a JS app with a Gemfile for its tooling stays a JS app.
    plan.confidence = !runnable ? 0.3 : !bundled ? 0.5 : framework ? 0.9 : 0.75;

    return {
      confidence: plan.confidence,
      specificity: framework ? 2 : 1,
      plan,
      explanation,
      warnings,
    };
  },
};

async function envFromExamples(
  snapshot: SourceSnapshot,
  files: ReadonlySet<string>,
  already: readonly PlanEnvVar[],
): Promise<PlanEnvVar[]> {
  const file = ENV_EXAMPLE_FILES.find((f) => files.has(f));
  const text = file ? await snapshot.readText(file) : undefined;
  const taken = new Set([...MANAGED_ENV, ...already.map((v) => v.key)]);
  return text ? parseEnvExample(text).filter((v) => !taken.has(v.key)) : [];
}
