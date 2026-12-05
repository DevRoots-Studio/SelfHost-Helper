import type { Step } from "@selfhost/domain";
import type { SourceSnapshot } from "@selfhost/plugin-sdk";
import { parse } from "smol-toml";
import {
  parsePipfileLock,
  parsePoetryLock,
  pipfileRequirements,
  type LockResult,
} from "./lockfiles.js";

/** A dependency by its normalized name (PEP 503), with the extras it asks for. */
export interface Dependency {
  name: string;
  extras: string[];
}

export interface PyProject {
  project?: { name?: unknown; dependencies?: unknown; "requires-python"?: unknown };
  "build-system"?: unknown;
  tool?: {
    poetry?: { name?: unknown; dependencies?: unknown; "package-mode"?: unknown };
  };
}

/** `Flask_SQLAlchemy` and `flask.sqlalchemy` are the same package as `flask-sqlalchemy`. */
export const normalizeName = (name: string) =>
  name
    .trim()
    .toLowerCase()
    .replace(/[-_.]+/g, "-");

/** One PEP 508 requirement ("fastapi[standard]>=0.110; python_version>'3.8'"), or undefined. */
export function parseRequirement(line: string): Dependency | undefined {
  const text = line.replace(/\s#.*$/, "").trim();
  if (!text || text.startsWith("#") || text.startsWith("-")) return undefined; // options, -r, -e
  const match = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[([^\]]*)\])?/.exec(text);
  if (!match?.[1]) return undefined;
  const extras = (match[2] ?? "")
    .split(",")
    .map((e) => normalizeName(e))
    .filter(Boolean);
  return { name: normalizeName(match[1]), extras };
}

export function parseRequirementsTxt(text: string): Dependency[] {
  return text
    .split(/\r?\n/)
    .map(parseRequirement)
    .filter((d): d is Dependency => d !== undefined);
}

export async function readToml<T>(snapshot: SourceSnapshot, file: string): Promise<T | undefined> {
  const text = await snapshot.readText(file);
  if (text === undefined) return undefined;
  try {
    return parse(text, { unsafeKeyBehaviour: "drop" }) as T;
  } catch {
    return undefined;
  }
}

/** Everything the app depends on, from whichever manifests it has. */
export function dependenciesOf(opts: {
  requirements?: string;
  pyproject?: PyProject;
  pipfile?: { packages?: unknown };
}): Dependency[] {
  const out: Dependency[] = [];
  if (opts.requirements) out.push(...parseRequirementsTxt(opts.requirements));
  const pep621 = opts.pyproject?.project?.dependencies;
  if (Array.isArray(pep621)) {
    for (const d of pep621) {
      const dep = typeof d === "string" ? parseRequirement(d) : undefined;
      if (dep) out.push(dep);
    }
  }
  for (const table of [opts.pyproject?.tool?.poetry?.dependencies, opts.pipfile?.packages]) {
    if (table && typeof table === "object") {
      for (const [name, spec] of Object.entries(table)) {
        if (normalizeName(name) === "python") continue;
        const extras =
          spec && typeof spec === "object" && Array.isArray((spec as { extras?: unknown }).extras)
            ? ((spec as { extras: unknown[] }).extras.filter(
                (e) => typeof e === "string",
              ) as string[])
            : [];
        out.push({ name: normalizeName(name), extras: extras.map(normalizeName) });
      }
    }
  }
  return out;
}

export interface Installer {
  /** Shown to the user: "uv (from uv.lock)". */
  what: string;
  steps: Step[];
  lockfile?: string;
  warnings: string[];
}

export interface LockInputs {
  poetryLock?: string | undefined;
  pipfileLock?: string | undefined;
  pipfile?: { packages?: unknown } | undefined;
}

/** Pinned requirements per step: a step takes at most 200 arguments, a plan 20 steps. */
const SPECS_PER_STEP = 100;
const MAX_LOCK_STEPS = 12;

/** `uv pip install` steps for these requirements, or undefined if there are too many. */
function pinnedSteps(specs: string[], flags: string[]): Step[] | undefined {
  const steps: Step[] = [];
  for (let i = 0; i < specs.length; i += SPECS_PER_STEP) {
    steps.push({
      command: "uv",
      args: ["pip", "install", ...flags, ...specs.slice(i, i + SPECS_PER_STEP)],
    });
  }
  return steps.length > MAX_LOCK_STEPS ? undefined : steps;
}

/** Poetry apps with `package-mode = false` have nothing to build or install. */
function installsProject(pyproject: PyProject | undefined): boolean {
  if (!pyproject?.["build-system"]) return false;
  return pyproject.tool?.poetry?.["package-mode"] !== false;
}

/**
 * How to install the app into `.venv` with uv. A uv lockfile is followed exactly; then Poetry and
 * Pipenv lockfiles, whose pins are installed one by one (ADR-0047); otherwise requirements.txt,
 * then the dependencies in pyproject.toml. Nothing is written into the app's manifests.
 */
export function installerFor(
  files: ReadonlySet<string>,
  pyproject: PyProject | undefined,
  locks: LockInputs = {},
): Installer {
  const venv: Step = { command: "uv", args: ["venv", "--allow-existing", ".venv"] };
  const warnings: string[] = [];
  if (files.has("uv.lock") && pyproject) {
    return {
      what: "uv (from uv.lock)",
      lockfile: "uv.lock",
      steps: [{ command: "uv", args: ["sync", "--frozen", "--no-dev"] }],
      warnings,
    };
  }

  // Lockfiles uv can't read: install the pinned versions, and nothing else.
  const locked: { file: string; result: LockResult }[] = [];
  if (locks.poetryLock !== undefined) {
    locked.push({
      file: "poetry.lock",
      result: parsePoetryLock(locks.poetryLock, pyproject?.tool?.poetry?.dependencies),
    });
  }
  if (locks.pipfileLock !== undefined) {
    locked.push({ file: "Pipfile.lock", result: parsePipfileLock(locks.pipfileLock) });
  }
  for (const { file, result } of locked) {
    if (!result.ok) {
      warnings.push(`${file} isn't used: ${result.reason}.`);
      continue;
    }
    const pins = pinnedSteps(result.specs, ["--no-deps"]);
    if (!pins) {
      warnings.push(`${file} isn't used: it lists too many packages (${result.specs.length}).`);
      continue;
    }
    const project: Step[] =
      file === "poetry.lock" && installsProject(pyproject)
        ? [{ command: "uv", args: ["pip", "install", "--no-deps", "."] }]
        : [];
    if (files.has("requirements.txt")) warnings.push(`requirements.txt isn't used; ${file} is.`);
    return {
      what: `uv (the exact versions in ${file})`,
      lockfile: file,
      steps: [venv, ...pins, ...project],
      warnings: [
        ...warnings,
        "Package hashes in the lockfile aren't checked; the versions are exact.",
      ],
    };
  }

  if (files.has("requirements.txt")) {
    return {
      what: "uv (from requirements.txt)",
      steps: [venv, { command: "uv", args: ["pip", "install", "-r", "requirements.txt"] }],
      warnings: [
        ...warnings,
        ...(files.has("Pipfile") ? ["The Pipfile isn't used; requirements.txt is."] : []),
      ],
    };
  }
  if (pyproject) {
    const pep621 = Array.isArray(pyproject.project?.dependencies);
    return {
      what: "uv (from pyproject.toml)",
      steps: [
        venv,
        pep621 || !pyproject["build-system"]
          ? { command: "uv", args: ["pip", "install", "-r", "pyproject.toml"] }
          : { command: "uv", args: ["pip", "install", "."] },
      ],
      warnings: [...warnings, "There's no lockfile, so installs may pick newer package versions."],
    };
  }
  if (files.has("Pipfile")) {
    const specs = pipfileRequirements(locks.pipfile?.packages);
    const pins = specs?.length ? pinnedSteps(specs, []) : undefined;
    if (pins) {
      return {
        what: "uv (from Pipfile)",
        steps: [venv, ...pins],
        warnings: [
          ...warnings,
          "There's no Pipfile.lock, so installs may pick newer package versions.",
        ],
      };
    }
    return {
      what: "uv",
      steps: [venv],
      warnings: [
        ...warnings,
        "The Pipfile couldn't be used. Run `pipenv lock`, or export it (pipenv requirements > requirements.txt).",
      ],
    };
  }
  return {
    what: "uv",
    steps: [venv],
    warnings: [
      ...warnings,
      "There's no requirements.txt or pyproject.toml, so no packages are installed.",
    ],
  };
}
