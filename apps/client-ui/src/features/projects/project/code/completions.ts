import {
  completeAnyWord,
  type Completion,
  type CompletionContext,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { scopeCompletionSource } from "@codemirror/lang-javascript";
import { EditorState, type Extension } from "@codemirror/state";

const NODE_BUILTINS = [
  "assert",
  "buffer",
  "child_process",
  "crypto",
  "dns",
  "events",
  "fs",
  "fs/promises",
  "http",
  "https",
  "net",
  "os",
  "path",
  "process",
  "readline",
  "stream",
  "timers/promises",
  "url",
  "util",
  "worker_threads",
  "zlib",
];

const NODE_GLOBALS: Completion[] = [
  { label: "process", type: "variable", detail: "Node.js" },
  { label: "require", type: "function", detail: "Node.js" },
  { label: "module", type: "variable", detail: "Node.js" },
  { label: "exports", type: "variable", detail: "Node.js" },
  { label: "__dirname", type: "variable", detail: "Node.js" },
  { label: "__filename", type: "variable", detail: "Node.js" },
  { label: "Buffer", type: "class", detail: "Node.js" },
  { label: "process.env", type: "property", detail: "environment variables" },
  { label: "process.env.PORT", type: "property", detail: "the port SelfHost Helper gives the app" },
];

/** Package names inside `from "…"`, `import("…")` and `require("…")`. */
function importSource(packages: readonly string[]): CompletionSource {
  const options: Completion[] = [
    ...packages.map((name) => ({ label: name, type: "namespace", detail: "dependency", boost: 2 })),
    ...NODE_BUILTINS.map((name) => ({
      label: `node:${name}`,
      type: "namespace",
      detail: "Node.js",
    })),
  ];
  return (context: CompletionContext) => {
    const before = context.state.sliceDoc(Math.max(0, context.pos - 200), context.pos);
    const match =
      /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)(["'])([^"'\n]*)$/m.exec(
        before,
      );
    if (!match) return null;
    const typed = match[2] ?? "";
    if (typed.startsWith(".") || typed.startsWith("/")) return null;
    return { from: context.pos - typed.length, options, validFor: /^[\w@/.:-]*$/ };
  };
}

const JS = /\.(m?[jt]sx?|c[jt]s)$/i;

/**
 * Completions without a language server: words already in the file for every language, plus
 * JavaScript/TypeScript globals, Node.js names and the app's own dependencies. Each language
 * package adds its own (keywords, snippets, local names, CSS properties, HTML tags, Python
 * builtins) through its language data.
 */
export function completionExtensions(path: string, packages: readonly string[]): Extension[] {
  const extra: CompletionSource[] = [completeAnyWord];
  if (JS.test(path)) {
    extra.push(importSource(packages), scopeCompletionSource(globalThis), (context) => {
      const word = context.matchBefore(/[\w$.]+/);
      if (!word || (word.from === word.to && !context.explicit)) return null;
      return { from: word.from, options: NODE_GLOBALS, validFor: /^[\w$.]*$/ };
    });
  }
  return extra.map((source) => EditorState.languageData.of(() => [{ autocomplete: source }]));
}

/** Dependency names from a package.json text (empty if it doesn't parse). */
export function packageNames(packageJson: string | null): string[] {
  if (!packageJson) return [];
  try {
    const pkg = JSON.parse(packageJson) as Record<string, unknown>;
    const names = new Set<string>();
    for (const key of ["dependencies", "devDependencies", "peerDependencies"]) {
      const deps = pkg[key];
      if (deps && typeof deps === "object") for (const name of Object.keys(deps)) names.add(name);
    }
    return [...names].sort();
  } catch {
    return [];
  }
}
