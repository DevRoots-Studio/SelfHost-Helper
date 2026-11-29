/** What a `go.mod` says, as far as running the app goes. */
export interface GoMod {
  /** `example.com/my-api/v2`; empty when the line is missing. */
  module: string;
  /** The `go` line: the oldest Go that builds the module (`1.22`, `1.22.3`). */
  go?: string;
  /** The `toolchain` line without its `go` prefix (`1.23.4`). */
  toolchain?: string;
  /** Required module paths. */
  requires: string[];
}

const stripComment = (line: string) => line.replace(/\/\/.*$/, "").trim();
const unquote = (s: string) => s.replace(/^"(.*)"$/, "$1").replace(/^`(.*)`$/, "$1");

/** Reads the directives that matter here; anything else (replace, exclude …) is skipped. */
export function parseGoMod(text: string): GoMod {
  const mod: GoMod = { module: "", requires: [] };
  let block: string | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = stripComment(raw);
    if (!line) continue;
    if (block) {
      if (line === ")") block = undefined;
      else if (block === "require") {
        const path = line.split(/\s+/)[0];
        if (path) mod.requires.push(unquote(path));
      }
      continue;
    }
    const [verb, ...rest] = line.split(/\s+/);
    if (rest[0] === "(") {
      block = verb;
      continue;
    }
    const value = rest[0] ? unquote(rest[0]) : undefined;
    if (!value) continue;
    if (verb === "module") mod.module = value;
    else if (verb === "go") mod.go = value;
    else if (verb === "toolchain") mod.toolchain = value.replace(/^go/, "");
    else if (verb === "require") mod.requires.push(value);
  }
  return mod;
}

/** `1.22.3` → [1, 22, 3]; `1.22` and `1.22rc1` → [1, 22, 0]. */
export function goVersionParts(version: string): [number, number, number] | undefined {
  const m = /^(?:go)?(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(version.trim());
  if (!m) return undefined;
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
}

export function compareGoVersions(a: string, b: string): number {
  const pa = goVersionParts(a) ?? [0, 0, 0];
  const pb = goVersionParts(b) ?? [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/**
 * The oldest Go the app accepts: the higher of its `go` and `toolchain` lines. Go keeps old code
 * building, so any newer release is fine too (ADR-0038). Undefined when go.mod names neither.
 */
export function minimumGo(mod: GoMod): string | undefined {
  const versions = [mod.go, mod.toolchain].filter(
    (v): v is string => typeof v === "string" && goVersionParts(v) !== undefined,
  );
  return versions.sort(compareGoVersions).at(-1);
}

/** The name `go build -o dir/` gives a main package: its path's last element, minus `/vN`. */
export function binaryName(modulePath: string, dir: string): string {
  const parts = (dir === "." ? modulePath : dir).split("/").filter(Boolean);
  let name = parts.at(-1) ?? "";
  if (dir === "." && /^v\d+$/.test(name) && parts.length > 1) name = parts.at(-2) ?? name;
  return name || "app";
}
