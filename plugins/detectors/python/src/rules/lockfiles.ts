import { parse } from "smol-toml";
import { normalizeName } from "./manifests.js";

/**
 * Poetry and Pipenv lockfiles (ADR-0047). uv can't read either, so the pinned versions become
 * PEP 508 requirements that `uv pip install --no-deps` installs exactly as locked.
 */
export type LockResult =
  /** `flask==3.0.3`, `pywin32==306 ; sys_platform == "win32"`, `lib @ git+https://…@<sha>`. */
  { ok: true; specs: string[] } | { ok: false; reason: string };

const fail = (reason: string): LockResult => ({ ok: false, reason });
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** A requirement line; markers follow ` ; ` (the space matters after a URL). */
function spec(name: string, pin: string, markers: unknown): string {
  const marker = typeof markers === "string" && markers.trim() ? ` ; ${markers.trim()}` : "";
  return `${name}${pin}${marker}`;
}

/** The markers that apply to the main group (Poetry 2 may give a table per group). */
function poetryMarkers(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (isRecord(value) && typeof value.main === "string") return value.main;
  return undefined;
}

/** The packages of a `poetry.lock` that the app itself needs (the main group, not dev tools). */
export function parsePoetryLock(text: string): LockResult {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch {
    return fail("poetry.lock couldn't be read");
  }
  const packages = isRecord(doc) ? doc.package : undefined;
  if (!Array.isArray(packages)) return fail("poetry.lock lists no packages");
  const specs: string[] = [];
  for (const raw of packages) {
    if (!isRecord(raw) || typeof raw.name !== "string" || typeof raw.version !== "string") {
      return fail("poetry.lock has a package without a name or version");
    }
    const inMain = Array.isArray(raw.groups)
      ? raw.groups.includes("main")
      : raw.category === undefined || raw.category === "main"; // Poetry 1.x
    if (!inMain || raw.optional === true) continue;
    const name = normalizeName(raw.name);
    const markers = poetryMarkers(raw.markers);
    const source = isRecord(raw.source) ? raw.source : undefined;
    if (!source || source.type === undefined) {
      specs.push(spec(name, `==${raw.version}`, markers));
    } else if (source.type === "git" && typeof source.url === "string") {
      const ref = source.resolved_reference ?? source.reference;
      if (typeof ref !== "string") return fail(`${raw.name} comes from git without a commit`);
      specs.push(spec(name, ` @ git+${source.url}@${ref}`, markers));
    } else {
      // A private index or a local path can't be told apart from PyPI by a plain pin.
      return fail(`${raw.name} comes from a ${String(source.type)} source`);
    }
  }
  return { ok: true, specs };
}

/** The `default` packages of a `Pipfile.lock` (not `develop`). */
export function parsePipfileLock(text: string): LockResult {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return fail("Pipfile.lock couldn't be read");
  }
  const table = isRecord(doc) ? doc.default : undefined;
  if (!isRecord(table)) return fail("Pipfile.lock lists no packages");
  const specs: string[] = [];
  for (const [rawName, entry] of Object.entries(table)) {
    if (!isRecord(entry)) return fail(`${rawName} has no details in Pipfile.lock`);
    const name = normalizeName(rawName);
    if (typeof entry.git === "string") {
      if (typeof entry.ref !== "string") return fail(`${rawName} comes from git without a commit`);
      specs.push(spec(name, ` @ git+${entry.git}@${entry.ref}`, entry.markers));
    } else if (typeof entry.file === "string" || typeof entry.path === "string") {
      return fail(`${rawName} comes from a file or path`);
    } else if (typeof entry.version === "string" && /^==\s*[^\s,]+$/.test(entry.version)) {
      if (typeof entry.index === "string" && entry.index !== "pypi") {
        return fail(`${rawName} comes from the ${entry.index} index`);
      }
      specs.push(spec(name, entry.version.replace(/\s/g, ""), entry.markers));
    } else {
      return fail(`${rawName} has no exact version in Pipfile.lock`);
    }
  }
  return { ok: true, specs };
}

/**
 * Pipfile `[packages]` without a lock: one requirement per entry. Only plain version strings
 * and `{version, extras, markers}` tables; git, path and custom-index entries give undefined.
 */
export function pipfileRequirements(packages: unknown): string[] | undefined {
  if (!isRecord(packages)) return undefined;
  const specs: string[] = [];
  for (const [rawName, value] of Object.entries(packages)) {
    const name = normalizeName(rawName);
    const entry = typeof value === "string" ? { version: value } : value;
    if (!isRecord(entry)) return undefined;
    if (entry.git || entry.path || entry.file || entry.editable || entry.index) return undefined;
    const version = typeof entry.version === "string" ? entry.version.trim() : "*";
    const extras = Array.isArray(entry.extras)
      ? entry.extras.filter((e): e is string => typeof e === "string")
      : [];
    const pin = version === "*" || !version ? "" : /^\d/.test(version) ? `==${version}` : version;
    specs.push(spec(`${name}${extras.length ? `[${extras.join(",")}]` : ""}`, pin, entry.markers));
  }
  return specs;
}

/** Poetry's version syntax (`^3.11`, `~3.10`, `3.12.*`) as a PEP 440 range, or undefined. */
export function poetryPythonRange(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.trim();
  if (!v || v.includes("||")) return undefined;
  const caret = /^\^\s*(\d+)(?:\.(\d+))?/.exec(v);
  if (caret?.[1]) return `>=${caret[1]}.${caret[2] ?? 0},<${Number(caret[1]) + 1}`;
  const tilde = /^~\s*(\d+)\.(\d+)/.exec(v);
  if (tilde?.[1] && tilde[2]) {
    return `>=${tilde[1]}.${tilde[2]},<${tilde[1]}.${Number(tilde[2]) + 1}`;
  }
  return v.replace(/\s+/g, "");
}

/** A Pipfile `[requires] python_version = "3.11"` as a range. */
export function pipfilePythonRange(requires: unknown): string | undefined {
  const v = isRecord(requires) ? requires.python_version : undefined;
  return typeof v === "string" && /^\d+\.\d+$/.test(v) ? `==${v}.*` : undefined;
}
