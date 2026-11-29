import type { Plan, PlanEnvVar, Step } from "@selfhost/domain";
import {
  ENV_EXAMPLE_FILES,
  parseEnvExample,
  type Detection,
  type Detector,
  type SourceSnapshot,
} from "@selfhost/plugin-sdk";
import { binaryName, minimumGo, parseGoMod } from "./rules/go-mod.js";

/** Settings the daemon provides itself; never ask the user for them. */
const MANAGED_ENV = new Set(["PORT"]);
/** Where builds go, inside the app folder (ignored by detection and Docker builds). */
export const GO_OUTPUT_DIR = ".selfhost/bin";
/** How many .go files we read looking for `package main`. */
const MAX_READS = 200;

const FRAMEWORKS: readonly { module: RegExp; name: string; readsPort?: RegExp }[] = [
  // gin's Run() with no address listens on PORT.
  { module: /^github\.com\/gin-gonic\/gin$/, name: "Gin", readsPort: /\.Run\(\s*\)/ },
  { module: /^github\.com\/labstack\/echo(\/v\d+)?$/, name: "Echo" },
  { module: /^github\.com\/gofiber\/fiber(\/v\d+)?$/, name: "Fiber" },
  { module: /^github\.com\/go-chi\/chi(\/v\d+)?$/, name: "chi" },
  { module: /^github\.com\/gorilla\/mux$/, name: "Gorilla mux" },
];

const READS_PORT = /(Getenv|LookupEnv)\(\s*"PORT"\s*\)/;
const PACKAGE_MAIN = /^\s*package\s+main\b/m;

const dirOf = (file: string) => (file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".");
const isSource = (file: string) =>
  file.endsWith(".go") &&
  !file.endsWith("_test.go") &&
  !/(^|\/)(vendor|testdata|examples?|_[^/]*|\.[^/]*)\//.test(file);

/** Where main packages may be, best first: the root, then cmd/<name>, then anything else. */
function candidateDirs(files: readonly string[]): string[] {
  const dirs = [...new Set(files.filter(isSource).map(dirOf))];
  const rank = (d: string) => (d === "." ? 0 : /^cmd\/[^/]+$/.test(d) ? 1 : 2);
  return dirs.sort(
    (a, b) => rank(a) - rank(b) || a.split("/").length - b.split("/").length || a.localeCompare(b),
  );
}

interface MainPackage {
  dir: string;
  /** The package's own source, to look for PORT. */
  text: string;
}

async function mainPackages(snapshot: SourceSnapshot): Promise<MainPackage[]> {
  const found: MainPackage[] = [];
  let reads = 0;
  for (const dir of candidateDirs(snapshot.files)) {
    const sources = snapshot.files.filter((f) => isSource(f) && dirOf(f) === dir);
    let text = "";
    let main = false;
    for (const file of sources) {
      if (reads++ >= MAX_READS) break;
      const content = (await snapshot.readText(file)) ?? "";
      if (!PACKAGE_MAIN.test(content)) break; // one package per folder
      main = true;
      text += content + "\n";
    }
    if (main) found.push({ dir, text });
  }
  return found;
}

/**
 * Go apps (09-detection-pipeline, ADR-0038): a `go.mod` module with a `main` package, built with a
 * managed Go into `.selfhost/bin` and run from there. Go's version is the oldest the module accepts
 * (`go`/`toolchain` lines); the web framework, when there is one, names the app on the review screen.
 */
export const goDetector: Detector = {
  id: "go",
  ecosystems: ["go"],

  async detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    const files = new Set(snapshot.files);
    if (!files.has("go.mod")) return null;
    const mod = parseGoMod((await snapshot.readText("go.mod")) ?? "");

    const mains = await mainPackages(snapshot);
    const modName = binaryName(mod.module, ".");
    // The root package first; else the one named after the module; else the first one.
    const main =
      mains.find((m) => m.dir === ".") ??
      mains.find((m) => binaryName(mod.module, m.dir) === modName) ??
      mains[0];
    const framework = FRAMEWORKS.find((f) => mod.requires.some((r) => f.module.test(r)));
    const minimum = minimumGo(mod);

    const warnings: string[] = [];
    let start: Step | undefined;
    const build: Step[] = [];
    if (main) {
      const pkg = main.dir === "." ? "." : `./${main.dir}`;
      const name = binaryName(mod.module, main.dir);
      build.push({ command: "go", args: ["build", "-o", `${GO_OUTPUT_DIR}/`, pkg] });
      start = { command: `./${GO_OUTPUT_DIR}/${name}`, args: [] };
      const others = mains.filter((m) => m !== main).map((m) => `./${m.dir}`);
      if (others.length) {
        warnings.push(
          `There are other programs here too (${others.join(", ")}); this runs ${pkg}. Change the build command to run another.`,
        );
      }
      const readsPort = READS_PORT.test(main.text) || framework?.readsPort?.test(main.text);
      if (!readsPort) warnings.push("Make sure the app listens on the port in the PORT setting.");
    } else {
      warnings.push(
        "Couldn't find a main package to run. Set the build and start commands by hand.",
      );
    }

    const vendored = files.has("vendor/modules.txt");
    const install: Step[] = vendored ? [] : [{ command: "go", args: ["mod", "download"] }];
    const what = framework ? `a Go app using ${framework.name}` : "a Go app";
    const explanation = [
      `This is ${what}.`,
      vendored
        ? "Its modules are already in the vendor folder."
        : "Its modules are downloaded with go mod download.",
      minimum
        ? `It's built with the newest Go (the app needs Go ${minimum} or newer).`
        : "It's built with the newest Go (go.mod doesn't name a version).",
      start ? `It's built into ${GO_OUTPUT_DIR} and starts with: ${start.command}` : "",
    ].filter(Boolean);

    const plan: Plan = {
      detector: "go",
      confidence: 0,
      runtime: {
        name: "go",
        version: minimum ?? "1",
        source: "managed",
        ...(!minimum && { flexible: true }),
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
    // go.mod says it all: only a main package is uncertain.
    plan.confidence = !start ? 0.3 : framework ? 0.9 : 0.8;

    return {
      confidence: plan.confidence,
      specificity: framework ? 2 : 1,
      plan,
      explanation,
      warnings,
      ...(mod.module && { suggestedName: modName }),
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
