import type { Step } from "@selfhost/domain";
import type { SourceSnapshot } from "@selfhost/plugin-sdk";
import { parse } from "smol-toml";

/** A dependency by its normalized name (PEP 503), with the extras it asks for. */
export interface Dependency {
  name: string;
  extras: string[];
}

export interface PyProject {
  project?: { name?: unknown; dependencies?: unknown; "requires-python"?: unknown };
  "build-system"?: unknown;
  tool?: { poetry?: { name?: unknown; dependencies?: unknown } };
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
    return parse(text) as T;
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

/**
 * How to install the app into `.venv` with uv. A uv lockfile is followed exactly; otherwise
 * requirements.txt, then the dependencies in pyproject.toml. Nothing is written into the app's
 * manifests (no lockfile is created for it).
 */
export function installerFor(
  files: ReadonlySet<string>,
  pyproject: PyProject | undefined,
): Installer {
  const venv: Step = { command: "uv", args: ["venv", "--allow-existing", ".venv"] };
  const warnings: string[] = [];
  if (files.has("poetry.lock")) {
    warnings.push(
      "poetry.lock isn't used: dependencies are installed with uv from pyproject.toml.",
    );
  }
  if (files.has("uv.lock") && pyproject) {
    return {
      what: "uv (from uv.lock)",
      lockfile: "uv.lock",
      steps: [{ command: "uv", args: ["sync", "--frozen", "--no-dev"] }],
      warnings,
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
    return {
      what: "uv",
      steps: [venv],
      warnings: [
        "Pipfile isn't supported yet. Export it to requirements.txt (pipenv requirements > requirements.txt).",
      ],
    };
  }
  return {
    what: "uv",
    steps: [venv],
    warnings: ["There's no requirements.txt or pyproject.toml, so no packages are installed."],
  };
}
