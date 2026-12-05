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

/** A Poetry `python = "..."` constraint as a marker, or undefined if it isn't a plain range. */
function pythonMarker(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const range = poetryPythonRange(value);
  if (!range) return undefined;
  const parts: string[] = [];
  for (const piece of range.split(",")) {
    const m = /^(>=|<=|==|!=|>|<)(\d+(?:\.\d+)?)(\.\*)?$/.exec(piece);
    if (!m?.[1] || !m[2] || m[3]) return undefined;
    parts.push(`python_version ${m[1]} "${m[2]}"`);
  }
  return parts.length ? parts.join(" and ") : undefined;
}

/** `a AND b`, where undefined means "always". */
function andMarkers(a: string | undefined, b: string | undefined): string | undefined {
  if (!a) return b;
  if (!b) return a;
  const wrap = (m: string) => (/\bor\b/.test(m) ? `(${m})` : m);
  return `${wrap(a)} and ${wrap(b)}`;
}

interface Edge {
  name: string; // normalised
  marker: string | undefined;
  optional: boolean;
  extras: string[];
}

/** The edges of a dependency table: strings, tables, or lists of tables (multi-constraint). */
function edgesOf(table: unknown, skipPython: boolean): Edge[] | undefined {
  if (table === undefined) return [];
  if (!isRecord(table)) return undefined;
  const edges: Edge[] = [];
  for (const [rawName, value] of Object.entries(table)) {
    if (skipPython && rawName.toLowerCase() === "python") continue;
    const variants: unknown[] = Array.isArray(value) ? value : [value];
    for (const v of variants) {
      if (typeof v === "string") {
        edges.push({
          name: normalizeName(rawName),
          marker: undefined,
          optional: false,
          extras: [],
        });
      } else if (isRecord(v)) {
        if (v.path !== undefined || v.url !== undefined || v.platform !== undefined) {
          return undefined;
        }
        let marker = typeof v.markers === "string" ? v.markers.trim() || undefined : undefined;
        if (v.python !== undefined) {
          const py = pythonMarker(v.python);
          if (!py) return undefined;
          marker = andMarkers(marker, py);
        }
        edges.push({
          name: normalizeName(rawName),
          marker,
          optional: v.optional === true,
          extras: Array.isArray(v.extras)
            ? v.extras.filter((e): e is string => typeof e === "string")
            : [],
        });
      } else {
        return undefined;
      }
    }
  }
  return edges;
}

const MAX_ALTERNATIVES = 8;

/**
 * Poetry before 2.1 doesn't record groups or markers per package, so the main set is walked from
 * the pyproject's own dependencies. Each package ends with the markers (OR over the paths that
 * reach it; none if any path is unconditional). Returns undefined when it can't be settled.
 */
function mainSetOf(
  byName: Map<string, Record<string, unknown>>,
  roots: unknown,
): Map<string, string | undefined> | undefined {
  const rootEdges = edgesOf(roots, true);
  if (!rootEdges) return undefined;
  // package -> alternatives ("" is unconditional) and the extras asked of it
  const state = new Map<string, { alts: Set<string>; extras: Set<string> }>();
  const queue: string[] = [];
  const reach = (edge: Edge, parentAlts: Iterable<string>): boolean => {
    if (!byName.has(edge.name)) return false;
    let st = state.get(edge.name);
    let changed = false;
    if (!st) {
      st = { alts: new Set(), extras: new Set() };
      state.set(edge.name, st);
      changed = true;
    }
    for (const alt of parentAlts) {
      const combined = andMarkers(alt || undefined, edge.marker) ?? "";
      if (!st.alts.has(combined)) {
        st.alts.add(combined);
        changed = true;
      }
    }
    for (const e of edge.extras) {
      if (!st.extras.has(e)) {
        st.extras.add(e);
        changed = true;
      }
    }
    if (st.alts.size > MAX_ALTERNATIVES) return false;
    if (changed) queue.push(edge.name);
    return true;
  };
  for (const edge of rootEdges) {
    if (edge.optional) continue;
    if (!reach(edge, [""])) return undefined;
  }
  for (let guard = 0; queue.length; guard++) {
    if (guard > 20000) return undefined;
    const name = queue.shift() as string;
    const pkg = byName.get(name) as Record<string, unknown>;
    const st = state.get(name) as { alts: Set<string>; extras: Set<string> };
    const edges = edgesOf(pkg.dependencies, false);
    if (!edges) return undefined;
    // Dependencies that the asked-for extras switch on.
    const enabled = new Set<string>();
    const extrasTable = isRecord(pkg.extras) ? pkg.extras : {};
    for (const extra of st.extras) {
      const list = extrasTable[extra];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (typeof item === "string") {
          enabled.add(normalizeName(item.split(/[\s([<>=!~;]/)[0] ?? ""));
        }
      }
    }
    for (const edge of edges) {
      if (edge.optional && !enabled.has(edge.name)) continue;
      if (!reach(edge, [...st.alts])) return undefined;
    }
  }
  const out = new Map<string, string | undefined>();
  for (const [name, st] of state) {
    if (st.alts.has("")) {
      out.set(name, undefined);
    } else {
      const alts = [...st.alts].sort();
      out.set(name, alts.length === 1 ? alts[0] : alts.map((a) => `(${a})`).join(" or "));
    }
  }
  return out;
}

/**
 * The packages of a `poetry.lock` that the app itself needs (the main group, not dev tools).
 * `roots` is the pyproject's `[tool.poetry.dependencies]`, needed for locks older than 2.1.
 */
export function parsePoetryLock(text: string, roots?: unknown): LockResult {
  let doc: unknown;
  try {
    doc = parse(text, { unsafeKeyBehaviour: "drop" });
  } catch {
    return fail("poetry.lock couldn't be read");
  }
  const packages = isRecord(doc) ? doc.package : undefined;
  if (!Array.isArray(packages)) return fail("poetry.lock lists no packages");
  const records: Record<string, unknown>[] = [];
  for (const raw of packages) {
    if (!isRecord(raw) || typeof raw.name !== "string" || typeof raw.version !== "string") {
      return fail("poetry.lock has a package without a name or version");
    }
    records.push(raw);
  }

  // Poetry 2.1+ writes `groups` and per-package markers; older locks need the walk.
  const grouped = records.every((r) => Array.isArray(r.groups));
  let walked: Map<string, string | undefined> | undefined;
  if (!grouped) {
    if (!isRecord(roots)) {
      return fail("it's from an older Poetry and there's no [tool.poetry] section to read");
    }
    walked = mainSetOf(new Map(records.map((r) => [normalizeName(r.name as string), r])), roots);
    if (!walked) {
      return fail("it's from an older Poetry and its dependencies can't be worked out");
    }
  }

  const specs: string[] = [];
  for (const raw of records) {
    const name = normalizeName(raw.name as string);
    let markers: string | undefined;
    if (walked) {
      if (!walked.has(name)) continue;
      markers = walked.get(name);
    } else {
      const groups = raw.groups as unknown[];
      if (!groups.includes("main") || raw.optional === true) continue;
      markers = poetryMarkers(raw.markers);
    }
    const source = isRecord(raw.source) ? raw.source : undefined;
    if (!source || source.type === undefined) {
      specs.push(spec(name, `==${raw.version as string}`, markers));
    } else if (source.type === "git" && typeof source.url === "string") {
      const ref = source.resolved_reference ?? source.reference;
      if (typeof ref !== "string") {
        return fail(`${String(raw.name)} comes from git without a commit`);
      }
      specs.push(spec(name, ` @ git+${source.url}@${ref}`, markers));
    } else {
      // A private index or a local path can't be told apart from PyPI by a plain pin.
      return fail(`${String(raw.name)} comes from a ${String(source.type)} source`);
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
