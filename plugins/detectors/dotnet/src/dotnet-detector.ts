import type { Plan, PlanEnvVar, Step } from "@selfhost/domain";
import {
  ENV_EXAMPLE_FILES,
  parseEnvExample,
  type Detection,
  type Detector,
  type SourceSnapshot,
} from "@selfhost/plugin-sdk";
import {
  channelOf,
  globalJsonSdk,
  isWeb,
  newestChannel,
  parseProject,
  type DotnetProject,
} from "./rules/msbuild.js";

/** Settings the daemon provides itself (ASP.NET Core gets its address with --urls). */
const MANAGED_ENV = new Set(["PORT", "ASPNETCORE_URLS", "ASPNETCORE_HTTP_PORTS"]);
/** Where `dotnet publish` puts the app, inside its folder (ignored by detection and Docker builds). */
export const DOTNET_OUTPUT_DIR = ".selfhost/publish";
/** The current LTS, for apps that don't name a framework. */
export const DEFAULT_CHANNEL = "10.0";
/** How many project files we read. */
const MAX_PROJECTS = 50;

const PROJECT_FILE = /\.(cs|fs|vb)proj$/;
const IGNORED_DIR = /(^|\/)(bin|obj|node_modules|\.[^/]*)\//;
const TEST_DIR = /(^|\/)tests?\//i;

interface Found {
  file: string;
  project: DotnetProject;
}

const depth = (file: string) => file.split("/").length;
const baseName = (file: string) => file.slice(file.lastIndexOf("/") + 1).replace(PROJECT_FILE, "");

/** What can run: web projects first, then console apps; the shallowest of each wins. */
function runnable(projects: readonly Found[]): Found[] {
  const rank = (f: Found) => (isWeb(f.project) ? 0 : 1);
  return projects
    .filter(
      (f) =>
        !f.project.isTest &&
        !TEST_DIR.test(f.file) &&
        (isWeb(f.project) || /^exe$/i.test(f.project.outputType ?? "")),
    )
    .sort(
      (a, b) => rank(a) - rank(b) || depth(a.file) - depth(b.file) || a.file.localeCompare(b.file),
    );
}

/**
 * .NET apps (09-detection-pipeline, ADR-0041): a project file that builds a web app (the Web SDK)
 * or a console app, published with a managed .NET SDK into `.selfhost/publish` and started with
 * `dotnet <App>.dll`. The SDK is the one `global.json` pins, else the newest of the project's
 * target framework's channel.
 */
export const dotnetDetector: Detector = {
  id: "dotnet",
  ecosystems: ["dotnet"],

  async detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    const files = new Set(snapshot.files);
    const projectFiles = snapshot.files
      .filter((f) => PROJECT_FILE.test(f) && !IGNORED_DIR.test(f))
      .sort((a, b) => depth(a) - depth(b) || a.localeCompare(b))
      .slice(0, MAX_PROJECTS);
    if (!projectFiles.length) return null;
    const projects: Found[] = [];
    for (const file of projectFiles) {
      projects.push({ file, project: parseProject((await snapshot.readText(file)) ?? "") });
    }
    const candidates = runnable(projects);
    const main = candidates[0];
    const pinned = files.has("global.json")
      ? globalJsonSdk((await snapshot.readText("global.json")) ?? "")
      : undefined;
    const target = main && newestChannel(main.project.targetFrameworks);

    const warnings: string[] = [];
    const build: Step[] = [];
    const install: Step[] = [];
    let start: Step | undefined;
    const web = !!main && isWeb(main.project);
    const framework = main?.project.targetFrameworks.find((t) => !channelOf(t));

    if (main && target) {
      const assembly = main.project.assemblyName ?? baseName(main.file);
      install.push({ command: "dotnet", args: ["restore", main.file] });
      build.push({
        command: "dotnet",
        args: [
          "publish",
          main.file,
          "-c",
          "Release",
          ...(main.project.targetFrameworks.length > 1 ? ["-f", target.tfm] : []),
          "-o",
          DOTNET_OUTPUT_DIR,
          "--no-restore",
        ],
      });
      start = {
        command: "dotnet",
        args: [
          `${DOTNET_OUTPUT_DIR}/${assembly}.dll`,
          // Command-line configuration, read by WebApplication.CreateBuilder(args).
          ...(web ? ["--urls", "http://${HOST}:${PORT}"] : []),
        ],
      };
      const others = candidates.filter((c) => c !== main).map((c) => c.file);
      if (others.length) {
        warnings.push(
          `There are other apps here too (${others.join(", ")}); this runs ${main.file}. Change the commands to run another.`,
        );
      }
      if (!web) warnings.push("Make sure the app listens on the port in the PORT setting.");
    } else if (main && framework) {
      warnings.push(
        `This is a .NET Framework app (${framework}). Only .NET (Core) apps, net5.0 and newer or netcoreapp, run here.`,
      );
    } else {
      warnings.push(
        main
          ? "Couldn't tell which .NET framework this app targets. Set the commands by hand."
          : "Couldn't find a web or console app to run (only libraries or tests). Set the commands by hand.",
      );
    }

    const channel = target?.channel;
    const what = web ? "an ASP.NET Core app" : main ? "a .NET console app" : "a .NET project";
    const explanation = [
      `This is ${what}${main ? ` (${main.file})` : ""}.`,
      pinned
        ? `It's built with the .NET SDK ${pinned} that global.json asks for.`
        : channel
          ? `It's built with the newest .NET ${channel} SDK (it targets ${target.tfm}).`
          : `It's built with the newest .NET ${DEFAULT_CHANNEL} SDK.`,
      start
        ? `It's published to ${DOTNET_OUTPUT_DIR} and starts with: dotnet ${start.args.join(" ")}`
        : "",
    ].filter(Boolean);

    const plan: Plan = {
      detector: "dotnet",
      confidence: 0,
      runtime: {
        name: "dotnet",
        version: pinned ?? channel ?? DEFAULT_CHANNEL,
        source: "managed",
        ...(!pinned && !channel && { flexible: true }),
      },
      install,
      build,
      ...(start && { start }),
      workdir: ".",
      ports: [{ name: "web", protocol: "http" }],
      env: await envFromExamples(snapshot, files),
      ...(start && {
        healthCheck: { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 },
      }),
      notes: explanation,
    };
    plan.confidence = !start ? 0.3 : web ? 0.9 : 0.75;

    return {
      confidence: plan.confidence,
      specificity: web ? 2 : 1,
      plan,
      explanation,
      warnings,
      ...(main && {
        suggestedName: (main.project.assemblyName ?? baseName(main.file))
          .replace(/[^A-Za-z0-9]+/g, "-")
          .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
          .replace(/^-+|-+$/g, "")
          .toLowerCase(),
      }),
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
