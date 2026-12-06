import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Caller } from "../../../gateway/access.js";
import { findExecutable } from "../../../core/tools/find-executable.js";
import type { AppContext } from "../app-context.js";
import { SearchService, charOffsets, window, type SearchInput } from "./search.service.js";

const caller = {} as Caller;
let root: string;
const ctx = { service: async () => ({}), root: () => root } as unknown as AppContext;
const defaults: SearchInput = {
  query: "",
  regex: false,
  caseSensitive: false,
  wholeWord: false,
  include: "",
  exclude: "",
  limit: 2000,
};

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-search-"));
  const put = (rel: string, content: string | Buffer) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  };
  put(
    "server.js",
    'const port = process.env.PORT;\nconsole.log("listening on " + port);\n// Port is set by the engine\n',
  );
  put("src/app.ts", "export const greeting = 'héllo wörld';\nexport const reported = 'support';\n");
  put("README.md", "# Demo\nRun it with npm start. PORT is given.\n");
  put("node_modules/lib/index.js", "const port = 1;\n");
  put(".git/config", "port = 1\n");
  put("image.bin", Buffer.from([0x70, 0x6f, 0x72, 0x74, 0x00, 0x01]));
  put(".gitignore", "ignored.txt\n");
  put("ignored.txt", "port\n");
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const builtin = new SearchService({ ctx, ripgrep: async () => null });
const run = (service: SearchService, input: Partial<SearchInput>) =>
  service.search(caller, "svc", { ...defaults, ...input });
const where = (r: { matches: { path: string; line: number }[] }) =>
  r.matches.map((m) => `${m.path}:${m.line}`).sort();

describe("window and offsets", () => {
  it("keeps short lines whole and cuts long ones around the first match", () => {
    expect(window("abc port", [[4, 8]])).toEqual({ preview: "abc port", ranges: [[4, 8]] });
    const long = "x".repeat(500) + "port" + "y".repeat(500);
    const cut = window(long, [[500, 504]]);
    expect(cut.preview.length).toBeLessThanOrEqual(302);
    const [s, e] = cut.ranges[0]!;
    expect(cut.preview.slice(s, e)).toBe("port");
  });
  it("turns UTF-8 byte offsets into character offsets", () => {
    const text = "héllo wörld";
    // "wörld" starts at character 6, byte 7.
    expect(charOffsets(text, [[7, 13]])).toEqual([[6, 11]]);
  });
});

describe("built-in search", () => {
  it("finds plain text, ignoring case, in text files only", async () => {
    const r = await run(builtin, { query: "port" });
    expect(r.engine).toBe("builtin");
    // node_modules, .git and binary files are skipped.
    expect(where(r)).toEqual(
      expect.arrayContaining([
        "README.md:2",
        "server.js:1",
        "server.js:2",
        "server.js:3",
        "src/app.ts:2",
      ]),
    );
    expect(
      where(r).some(
        (w) => w.startsWith("node_modules") || w.startsWith(".git/") || w === "image.bin:1",
      ),
    ).toBe(false);
    const line = r.matches.find((m) => m.path === "server.js" && m.line === 1)!;
    expect(line.preview).toBe("const port = process.env.PORT;");
    expect(line.ranges).toEqual([
      [6, 10],
      [25, 29],
    ]);
  });
  it("matches case and whole words when asked", async () => {
    expect(where(await run(builtin, { query: "PORT", caseSensitive: true }))).toEqual([
      "README.md:2",
      "server.js:1",
    ]);
    const words = where(await run(builtin, { query: "port", wholeWord: true }));
    expect(words).not.toContain("src/app.ts:2"); // "reported", "support"
    expect(words).toContain("server.js:1");
  });
  it("takes a regular expression, and says when it isn't one", async () => {
    expect(where(await run(builtin, { query: "h.llo", regex: true }))).toEqual(["src/app.ts:1"]);
    await expect(run(builtin, { query: "(", regex: true })).rejects.toThrow(/valid pattern/);
  });
  it("keeps to the included globs and skips the excluded ones", async () => {
    expect(where(await run(builtin, { query: "port", include: "*.md" }))).toEqual(["README.md:2"]);
    // "export" and "reported" both contain "port".
    expect(where(await run(builtin, { query: "port", include: "src/**" }))).toEqual([
      "src/app.ts:1",
      "src/app.ts:2",
    ]);
    expect(where(await run(builtin, { query: "port", exclude: "*.js, *.md" }))).toEqual([
      "ignored.txt:1",
      "src/app.ts:1",
      "src/app.ts:2",
    ]);
  });
  it("stops at the limit and says so", async () => {
    const r = await run(builtin, { query: "port", limit: 2 });
    expect(r.matches).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });
});

// ripgrep and the built-in search agree (when this computer has ripgrep; CI may not).
const rg = findExecutable("rg");
describe.skipIf(!rg)("ripgrep", () => {
  const ripgrep = new SearchService({ ctx, ripgrep: async () => rg! });
  it("finds the same lines, and also honours .gitignore", async () => {
    const r = await run(ripgrep, { query: "port" });
    expect(r.engine).toBe("ripgrep");
    const b = where(await run(builtin, { query: "port" })).filter((w) => w !== "ignored.txt:1");
    expect(where(r)).toEqual(b);
    const line = r.matches.find((m) => m.path === "server.js" && m.line === 1)!;
    expect(line.ranges).toEqual([
      [6, 10],
      [25, 29],
    ]);
  });
  it("handles case, words, regex, globs and multibyte text the same way", async () => {
    for (const input of [
      { query: "PORT", caseSensitive: true },
      { query: "port", wholeWord: true },
      { query: "h.llo", regex: true },
      { query: "port", include: "src/**" },
      { query: "port", exclude: "*.js, *.md" },
    ]) {
      const b = where(await run(builtin, input)).filter((w) => w !== "ignored.txt:1");
      expect(where(await run(ripgrep, input)), JSON.stringify(input)).toEqual(b);
    }
    const accented = await run(ripgrep, { query: "wörld" });
    const m = accented.matches[0]!;
    expect(m.preview.slice(m.ranges[0]![0], m.ranges[0]![1])).toBe("wörld");
    await expect(run(ripgrep, { query: "(", regex: true })).rejects.toThrow(/valid pattern/);
  });
});
