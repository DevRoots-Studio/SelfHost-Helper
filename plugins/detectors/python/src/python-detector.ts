import type { Plan, PlanEnvVar, Step } from "@selfhost/domain";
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
  type PythonContext,
} from "./rules/frameworks.js";
import {
  dependenciesOf,
  installerFor,
  readToml,
  type Dependency,
  type PyProject,
} from "./rules/manifests.js";
import { pipfilePythonRange, poetryPythonRange } from "./rules/lockfiles.js";
import { resolvePythonVersion } from "./rules/python-version.js";

/** Settings the daemon provides itself; never ask the user for them. */
const MANAGED_ENV = new Set(["PORT", "HOST", "PYTHONUNBUFFERED"]);
const MANIFESTS = [
  "pyproject.toml",
  "requirements.txt",
  "Pipfile",
  "Pipfile.lock",
  "poetry.lock",
  "uv.lock",
  "setup.py",
];
const ENTRY_SCRIPTS = ["main.py", "app.py", "manage.py"];

/** Chat bot libraries (normalized names): an app on one of these has no web port. */
export const BOT_LIBRARIES = [
  "discord-py",
  "py-cord",
  "nextcord",
  "python-telegram-bot",
  "aiogram",
  "pytelegrambotapi",
  "slack-bolt",
];

/**
 * Python apps (09-detection-pipeline, ADR-0037): dependencies from uv.lock, requirements.txt or
 * pyproject.toml, installed with uv into the app's `.venv`; Python version from
 * `.python-version` or `requires-python`; presets for Django, FastAPI, Flask and Streamlit.
 */
export const pythonDetector: Detector = {
  id: "python",
  ecosystems: ["python"],

  async detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    const files = new Set(snapshot.files);
    const manifest = MANIFESTS.some((f) => files.has(f));
    if (!manifest && !ENTRY_SCRIPTS.some((f) => files.has(f))) return null;

    const pyproject = files.has("pyproject.toml")
      ? await readToml<PyProject>(snapshot, "pyproject.toml")
      : undefined;
    const requirements = files.has("requirements.txt")
      ? await snapshot.readText("requirements.txt")
      : undefined;
    const pipfile = files.has("Pipfile")
      ? await readToml<{ packages?: unknown; requires?: unknown }>(snapshot, "Pipfile")
      : undefined;
    const poetryLock = files.has("poetry.lock")
      ? await snapshot.readText("poetry.lock")
      : undefined;
    const pipfileLock = files.has("Pipfile.lock")
      ? await snapshot.readText("Pipfile.lock")
      : undefined;
    const deps = new Map<string, Dependency>();
    for (const dep of dependenciesOf({
      ...(requirements !== undefined && { requirements }),
      ...(pyproject && { pyproject }),
      ...(pipfile && { pipfile }),
    })) {
      if (!deps.has(dep.name)) deps.set(dep.name, dep);
    }

    const scripts = Object.keys(
      (pyproject?.project as { scripts?: Record<string, unknown> } | undefined)?.scripts ?? {},
    );
    const ctx: PythonContext = {
      files,
      deps,
      read: (file) => snapshot.readText(file),
      scripts,
    };
    const framework = FRAMEWORKS.find((f) => f.matches(ctx));
    const generic = genericStart(ctx);
    const fw: FrameworkPlan = framework
      ? await framework.plan(ctx)
      : {
          what: "a Python app",
          ...(generic && { start: generic }),
          warnings: generic
            ? []
            : ["Couldn't find how to start it. Add a main.py, or set the start command by hand."],
        };

    const python = resolvePythonVersion({
      pythonVersionFile: await snapshot.readText(".python-version"),
      requiresPython:
        pyproject?.project?.["requires-python"] ??
        poetryPythonRange(
          (pyproject?.tool?.poetry?.dependencies as { python?: unknown } | undefined)?.python,
        ) ??
        pipfilePythonRange(pipfile?.requires),
    });
    const installer = installerFor(files, pyproject, { poetryLock, pipfileLock, pipfile });
    const install: Step[] = [
      ...installer.steps,
      ...(fw.extraPackages?.length
        ? [{ command: "uv", args: ["pip", "install", ...fw.extraPackages] }]
        : []),
    ];

    const explanation = [
      `This is ${fw.what}.`,
      `Its packages are installed with ${installer.what} into a .venv folder inside the app.`,
      python.source === "default"
        ? `It runs on Python ${python.version} (the app doesn't ask for a version).`
        : `It runs on Python ${python.version} (from ${python.source}).`,
      fw.start ? `It starts with: ${[fw.start.command, ...fw.start.args].join(" ")}` : "",
    ].filter(Boolean);

    // A chat bot (and no web framework) answers its chat service, not a port: a background app.
    const bot = !framework && BOT_LIBRARIES.some((name) => deps.has(name));
    if (bot) {
      explanation.push(
        "It's a bot: it talks to its chat service and has no web page, so it runs in the background.",
      );
    }
    const warnings = [...installer.warnings, ...(fw.warnings ?? [])];
    if (fw.start && !bot && !usesPlaceholders(fw.start.args)) {
      warnings.push("Make sure the app listens on the port in the PORT setting.");
    }

    const plan: Plan = {
      detector: "python",
      confidence: 0,
      runtime: {
        name: "python",
        version: python.version,
        source: "managed",
        ...(python.source === "default" && { flexible: true }),
      },
      packageManager: "uv",
      install,
      build: fw.build ?? [],
      ...(fw.start && { start: fw.start }),
      workdir: ".",
      ports: bot ? [] : [{ name: "web", protocol: "http" }],
      env: await envFromExamples(snapshot, files),
      ...(fw.start &&
        !bot && {
          healthCheck: { type: "tcp", port: "web", intervalMs: 10_000, timeoutMs: 3000 },
        }),
      notes: explanation,
    };
    // Below Node at equal footing: a JS app with a helper requirements.txt stays a JS app.
    plan.confidence = !fw.start ? 0.3 : !manifest ? 0.5 : framework ? 0.9 : 0.75;

    const name = pyproject?.project?.name ?? pyproject?.tool?.poetry?.name;
    return {
      confidence: plan.confidence,
      specificity: framework ? 2 : 1,
      plan,
      explanation,
      warnings,
      ...(typeof name === "string" && name.trim() && { suggestedName: name.trim() }),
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
