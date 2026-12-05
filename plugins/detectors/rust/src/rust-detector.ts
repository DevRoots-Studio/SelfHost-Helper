import type { Plan, PlanEnvVar, Step } from "@selfhost/domain";
import {
  ENV_EXAMPLE_FILES,
  parseEnvExample,
  type Detection,
  type Detector,
  type SourceSnapshot,
} from "@selfhost/plugin-sdk";
import { parse } from "smol-toml";

/** Settings the daemon provides itself; never ask the user for them. */
const MANAGED_ENV = new Set(["PORT", "HOST"]);

/** Where the release build goes: inside `.selfhost`, which detection and images skip. */
export const RUST_TARGET_DIR = ".selfhost/target";

interface CargoToml {
  package?: { name?: unknown; "default-run"?: unknown; "rust-version"?: unknown };
  bin?: { name?: unknown; path?: unknown }[];
  workspace?: { members?: unknown };
  dependencies?: Record<string, unknown>;
}

/** Web frameworks by crate, most specific first. */
const FRAMEWORKS: [crate: string, name: string][] = [
  ["axum", "Axum"],
  ["actix-web", "Actix Web"],
  ["rocket", "Rocket"],
  ["poem", "Poem"],
  ["warp", "Warp"],
  ["salvo", "Salvo"],
  ["tide", "Tide"],
  ["hyper", "Hyper"],
];

async function readToml<T>(snapshot: SourceSnapshot, file: string): Promise<T | undefined> {
  const text = await snapshot.readText(file);
  if (text === undefined) return undefined;
  try {
    return parse(text, { unsafeKeyBehaviour: "drop" }) as T;
  } catch {
    return undefined;
  }
}

export interface RustToolchain {
  /** `stable`, `1.82.0`, `nightly-2026-01-15`: a rustup channel, and the `rust:<tag>` image. */
  channel: string;
  source: "rust-toolchain.toml" | "rust-toolchain" | "default";
}

/** From `rust-toolchain.toml` (`[toolchain] channel`), the older plain `rust-toolchain`, or stable. */
export async function resolveToolchain(snapshot: SourceSnapshot): Promise<RustToolchain> {
  const toml = await readToml<{ toolchain?: { channel?: unknown } }>(
    snapshot,
    "rust-toolchain.toml",
  );
  if (typeof toml?.toolchain?.channel === "string" && toml.toolchain.channel.trim()) {
    return { channel: toml.toolchain.channel.trim(), source: "rust-toolchain.toml" };
  }
  const plain = (await snapshot.readText("rust-toolchain"))?.trim();
  if (plain) {
    // The legacy file is either a bare channel or TOML.
    const fromToml = /channel\s*=\s*["']([^"']+)["']/.exec(plain)?.[1];
    const channel = fromToml ?? plain.split(/\r?\n/)[0]?.trim();
    if (channel) return { channel, source: "rust-toolchain" };
  }
  return { channel: "stable", source: "default" };
}

/** The binary `cargo run` would pick: `default-run`, the bin named like the package, the only one. */
export function binaryOf(cargo: CargoToml, files: ReadonlySet<string>): string | undefined {
  const pkg = typeof cargo.package?.name === "string" ? cargo.package.name : undefined;
  const bins = new Set<string>(
    (cargo.bin ?? []).map((b) => b.name).filter((n): n is string => typeof n === "string"),
  );
  if (pkg && files.has("src/main.rs")) bins.add(pkg);
  for (const f of files) {
    const m = /^src\/bin\/([^/]+?)(?:\.rs|\/main\.rs)$/.exec(f);
    if (m?.[1]) bins.add(m[1]);
  }
  const defaultRun = cargo.package?.["default-run"];
  if (typeof defaultRun === "string" && bins.has(defaultRun)) return defaultRun;
  if (pkg && bins.has(pkg)) return pkg;
  return bins.size === 1 ? [...bins][0] : undefined;
}

/**
 * Rust apps (09-detection-pipeline, ADR-0045): built with a managed toolchain by
 * `cargo build --release` into `.selfhost/target`, then the binary runs; the toolchain from
 * `rust-toolchain(.toml)`, else stable. Axum, Actix Web, Rocket and other servers are named.
 */
export const rustDetector: Detector = {
  id: "rust",
  ecosystems: ["rust"],

  async detect(snapshot: SourceSnapshot): Promise<Detection | null> {
    const files = new Set(snapshot.files);
    if (!files.has("Cargo.toml")) return null;
    const cargo = (await readToml<CargoToml>(snapshot, "Cargo.toml")) ?? {};
    const deps = new Set(Object.keys(cargo.dependencies ?? {}));
    const framework = FRAMEWORKS.find(([crate]) => deps.has(crate))?.[1];
    const toolchain = await resolveToolchain(snapshot);
    const binary = binaryOf(cargo, files);
    const locked = files.has("Cargo.lock");
    const warnings: string[] = [];

    const install: Step[] = [
      { command: "cargo", args: ["fetch", ...(locked ? ["--locked"] : [])] },
    ];
    const build: Step[] = binary
      ? [
          {
            command: "cargo",
            args: [
              "build",
              "--release",
              ...(locked ? ["--locked"] : []),
              "--target-dir",
              RUST_TARGET_DIR,
              "--bin",
              binary,
            ],
          },
        ]
      : [];
    const start: Step | undefined = binary
      ? { command: `./${RUST_TARGET_DIR}/release/${binary}`, args: [] }
      : undefined;

    if (!binary) {
      warnings.push(
        cargo.workspace && !cargo.package
          ? "This is a Cargo workspace. Add the member to run as its own app, or set the commands by hand."
          : "Couldn't tell which program to run (no src/main.rs, or several binaries). Set the start command by hand.",
      );
    }
    if (!locked) warnings.push("There's no Cargo.lock, so builds may pick newer crate versions.");
    if (framework === "Rocket") {
      warnings.push(
        "Rocket listens on ROCKET_PORT and ROCKET_ADDRESS: set them to match the PORT setting.",
      );
    } else if (start) {
      warnings.push("Make sure the app listens on the port in the PORT setting.");
    }

    const what = framework
      ? `${/^[AEIOU]/.test(framework) ? "an" : "a"} ${framework} app`
      : binary
        ? "a Rust program"
        : "a Rust project";
    const explanation = [
      `This is ${what}.`,
      binary
        ? `It's built with cargo in release mode, into ${RUST_TARGET_DIR}, then ${binary} runs.`
        : "",
      toolchain.source === "default"
        ? "It's built with stable Rust (the app doesn't ask for a toolchain)."
        : `It's built with Rust ${toolchain.channel} (from ${toolchain.source}).`,
    ].filter(Boolean);

    const plan: Plan = {
      detector: "rust",
      confidence: 0,
      runtime: {
        name: "rust",
        version: toolchain.channel,
        source: "managed",
        ...(toolchain.source === "default" && { flexible: true }),
      },
      packageManager: "cargo",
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
    plan.confidence = !start ? 0.3 : framework ? 0.9 : 0.75;

    const name = typeof cargo.package?.name === "string" ? cargo.package.name : undefined;
    return {
      confidence: plan.confidence,
      specificity: framework ? 2 : 1,
      plan,
      explanation,
      warnings,
      ...(name?.trim() && { suggestedName: name.trim() }),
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
