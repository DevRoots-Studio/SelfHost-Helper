import type { Plan, PlanEnvVar } from "@selfhost/domain";
import {
  ENV_EXAMPLE_FILES,
  parseEnvExample,
  readJson,
  type Detection,
  type Detector,
  type SourceSnapshot,
} from "@selfhost/plugin-sdk";
import {
  FRAMEWORKS,
  genericStart,
  type FrameworkContext,
  type FrameworkPlan,
  type PackageJson,
} from "./rules/frameworks.js";
import { resolveNodeVersion } from "./rules/node-version.js";
import { detectPackageManager, installStep } from "./rules/package-manager.js";

/** Settings the daemon provides itself; never ask the user for them. */
const MANAGED_ENV = new Set(["PORT", "HOST", "HOSTNAME", "NODE_ENV"]);

/**
 * Node.js apps (09-detection-pipeline): package manager from `packageManager`/lockfile, Node
 * version from version files or `engines`, and framework presets for build/start/static output.
 */
/** Chat bot libraries: an app on one of these (and no web framework) has no web port. */
export const BOT_LIBRARIES = [
  "discord.js",
  "telegraf",
  "node-telegram-bot-api",
  "grammy",
  "@slack/bolt",
  "eris",
];

export const nodeDetector: Detector = {
  id: "node",
  ecosystems: ["javascript", "typescript"],

  async detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    if (!snapshot.files.includes("package.json")) return null;
    const pkg = await readJson<PackageJson>(snapshot, "package.json");
    if (!pkg || typeof pkg !== "object") {
      return null; // unreadable manifest: let other detectors (or the user) decide
    }
    const files = new Set(snapshot.files);
    const deps = new Set([
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ]);
    const pm = detectPackageManager(files, pkg.packageManager);
    const ctx: FrameworkContext = {
      pm,
      scripts: pkg.scripts ?? {},
      deps,
      files,
      ...(typeof pkg.main === "string" && { main: pkg.main }),
    };

    const framework = FRAMEWORKS.find((f) => f.matches(ctx));
    if (framework?.configFiles) {
      const configFile = framework.configFiles.find((f) => files.has(f));
      if (configFile) {
        const config = await snapshot.readText(configFile);
        if (config !== undefined) ctx.config = config;
      }
    }
    const generic = genericStart(ctx);
    const fw: FrameworkPlan = framework?.plan(ctx) ?? {
      what: "a Node.js app",
      build: ctx.scripts.build ? [{ command: pm.name, args: ["run", "build"] }] : [],
      ...(generic && { start: generic }),
      warnings: generic ? [] : ['Couldn\'t find how to start it. Add a "start" script.'],
    };

    const node = resolveNodeVersion({
      nodeVersionFile: await snapshot.readText(".node-version"),
      nvmrc: await snapshot.readText(".nvmrc"),
      engines: pkg.engines?.node,
    });

    // A chat bot (and no web framework) answers its chat service, not a port: a background app.
    const bot = !framework && BOT_LIBRARIES.some((name) => deps.has(name));
    const explanation = [
      `This is ${fw.what}.`,
      `It's installed with ${pm.name}${pm.lockfile ? ` (from ${pm.lockfile})` : ""}.`,
      node.source === "default"
        ? `It runs on Node ${node.version} (the current LTS; the app doesn't ask for a version).`
        : `It runs on Node ${node.version} (from ${node.source}).`,
      fw.staticOutput
        ? `After the build, the files in "${fw.staticOutput}" are served as a website.`
        : fw.start
          ? `It starts with: ${[fw.start.command, ...fw.start.args].join(" ")}`
          : "",
      bot
        ? "It's a bot: it talks to its chat service and has no web page, so it runs in the background."
        : "",
    ].filter(Boolean);

    const warnings = [...(fw.warnings ?? [])];
    if (!pm.lockfile)
      warnings.push("There's no lockfile, so installs may pick newer package versions.");
    if (pkg.workspaces !== undefined || files.has("pnpm-workspace.yaml")) {
      warnings.push("This looks like a monorepo; it's treated as one app for now.");
    }

    const runnable = fw.start !== undefined || fw.staticOutput !== undefined;
    const plan: Plan = {
      detector: "node",
      confidence: 0,
      runtime: {
        name: "node",
        version: node.version,
        source: "managed",
        ...(node.source === "default" && { flexible: true }),
      },
      packageManager: pm.version ? `${pm.name}@${pm.version}` : pm.name,
      install: [installStep(pm, files)],
      build: fw.build,
      ...(fw.start && { start: fw.start }),
      ...(fw.staticOutput && { staticOutput: fw.staticOutput }),
      workdir: ".",
      ports:
        fw.staticOutput || bot
          ? []
          : [{ name: "web", ...(fw.port && { target: fw.port }), protocol: "http" }],
      env: await envFromExamples(snapshot, files),
      ...(!fw.staticOutput &&
        !bot &&
        fw.start && {
          healthCheck: { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 },
        }),
      notes: explanation,
    };
    plan.confidence = !runnable ? 0.3 : framework ? 0.95 : 0.8;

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
): Promise<PlanEnvVar[]> {
  const file = ENV_EXAMPLE_FILES.find((f) => files.has(f));
  const text = file ? await snapshot.readText(file) : undefined;
  return text ? parseEnvExample(text).filter((v) => !MANAGED_ENV.has(v.key)) : [];
}
