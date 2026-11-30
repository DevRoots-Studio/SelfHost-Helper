import path from "node:path";
import type { Plan, PlanRuntime, Step } from "@selfhost/domain";
import { fillPlaceholders, usesPlaceholders } from "@selfhost/plugin-sdk";

/** Serves static sites (ADR-0025) inside containers. */
export const STATIC_IMAGE = "nginx:1.27-alpine";
const STATIC_ROOT = "/usr/share/nginx/html";
const APP_ROOT = "/app";
/** Port a container listens on when its start command takes the port as an argument. */
export const PLACEHOLDER_PORT = 8000;
/** The uv Python images install, the same release the native runtime uses (ADR-0037). */
export const DOCKER_UV_VERSION = "0.12.24";
/** Composer in PHP images, the same release the native runtime pins (ADR-0044). */
export const DOCKER_COMPOSER_VERSION = "2.11.2";

export interface GeneratedDockerfile {
  dockerfile: string;
  /** Port the container listens on when it is fixed by the image (nginx: 80); otherwise PORT. */
  fixedPort?: number;
}

/** What a generated image is built from, when the project has no Dockerfile of its own. */
export const DEFAULT_DOCKERIGNORE = [
  "# Written by SelfHost Helper for its generated Dockerfile; add a .dockerignore to the project to replace it.",
  "node_modules",
  ".venv",
  "__pycache__",
  ".selfhost",
  // .NET's restore state names the host's paths; the container restores its own.
  "**/obj",
  // Gems installed on the host, possibly for another platform; the image installs its own.
  "vendor/bundle",
  ".bundle",
  ".git",
  ".env",
  ".env.*",
  "*.log",
  ".DS_Store",
  "",
].join("\n");

/**
 * Base image for a plan's runtime; plain Debian when the plan needs none. Java builds use the
 * official Maven or Gradle image for the plan's tool version and JDK (they ship Eclipse Temurin).
 */
export function baseImage(runtime: PlanRuntime | undefined, packageManager?: string): string {
  if (!runtime) return "debian:stable-slim";
  if (runtime.source === "image") return `${runtime.name}:${runtime.version}`;
  switch (runtime.name) {
    case "node":
      return `node:${runtime.version}-slim`;
    case "bun":
      return `oven/bun:${runtime.version}-slim`;
    case "python":
      return `python:${runtime.version}-slim`;
    case "go":
      // The image's Go meets the app's minimum (go.mod's go/toolchain line).
      return `golang:${runtime.version}`;
    case "java": {
      // Fully named: Podman only resolves short names it has an alias for, and these have none.
      const [tool, version] = (packageManager ?? "").split("@");
      const hub = "docker.io/library";
      if (tool === "maven" && version) {
        return `${hub}/maven:${version}-eclipse-temurin-${runtime.version}`;
      }
      if (tool === "gradle" && version) return `${hub}/gradle:${version}-jdk${runtime.version}`;
      return `${hub}/eclipse-temurin:${runtime.version}-jdk`;
    }
    case "dotnet":
      // Tagged by channel (`8.0`) or by the exact SDK global.json pins (`8.0.404`).
      return `mcr.microsoft.com/dotnet/sdk:${runtime.version}`;
    case "rust": {
      // The official image's tags are versions (`1.82.0`, `1.82`); `stable` is its newest (`1`).
      // Nightly toolchains come from the rust-lang project's own image (undated).
      const channel = runtime.version;
      if (channel.startsWith("nightly")) return "docker.io/rustlang/rust:nightly";
      return `docker.io/library/rust:${/^\d+\.\d+/.test(channel) ? channel : "1"}`;
    }
    case "php":
      // The official CLI image (pdo_sqlite, mbstring, openssl, curl built in); fully named, for Podman.
      return `docker.io/library/php:${runtime.version}-cli`;
    case "ruby":
      // The full image: native gems (puma, nokogiri on some platforms) need its compiler.
      // Bundler installs into the image's own GEM_HOME. Fully named, for Podman.
      return `docker.io/library/ruby:${runtime.version}`;
    default:
      throw new Error(`Docker images for ${runtime.name} aren't supported yet`);
  }
}

const json = (args: readonly string[]) => JSON.stringify(args);
const posix = (...parts: string[]) => path.posix.join(...parts.map((p) => p.replace(/\\/g, "/")));

/** Exec form: no shell between the plan and the process (06-security), unless the step asks. */
function command(step: Step): string {
  return step.shell
    ? json(["sh", "-c", [step.command, ...step.args].join(" ")])
    : json([step.command, ...step.args]);
}

/** Installs the package manager a plan names, where the base image doesn't ship it. */
function packageManagerSetup(plan: Plan, workdir: string): string[] {
  if (plan.runtime?.name === "php" && plan.packageManager === "composer") {
    // Composer from its official image, at the version the native runtime pins; unzip and git
    // for packages it fetches as archives or clones.
    return [
      `COPY --from=docker.io/library/composer:${DOCKER_COMPOSER_VERSION} /usr/bin/composer /usr/local/bin/composer`,
      "RUN apt-get update && apt-get install -y --no-install-recommends git unzip \\",
      "    && rm -rf /var/lib/apt/lists/*",
      "ENV COMPOSER_ALLOW_SUPERUSER=1 COMPOSER_NO_INTERACTION=1",
    ];
  }
  if (plan.runtime?.name === "python") {
    // The image's own Python, never a download; the app's .venv comes first on PATH.
    const venv = posix(workdir, ".venv");
    return [
      `RUN ${json(["pip", "install", "--no-cache-dir", `uv==${DOCKER_UV_VERSION}`])}`,
      "ENV UV_NO_MANAGED_PYTHON=1 UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy UV_NO_CACHE=1 \\",
      `    PYTHONUNBUFFERED=1 VIRTUAL_ENV=${venv} PATH=${venv}/bin:$PATH`,
    ];
  }
  if (plan.runtime?.name !== "node" || !plan.packageManager) return [];
  const [name, version] = plan.packageManager.split("@");
  if (name === "pnpm") {
    return [
      `RUN ${json(["npm", "install", "--global", "--force", `pnpm@${version ?? "latest"}`])}`,
    ];
  }
  // Yarn 2+ is only distributed through corepack; Yarn 1 is already in the image.
  if (name === "yarn" && version && Number(version.split(".")[0]) >= 2) {
    return [`RUN ${json(["corepack", "enable"])}`];
  }
  return [];
}

function stepLines(workdir: string, steps: readonly Step[]): string[] {
  const lines: string[] = [];
  for (const step of steps) {
    if (step.cwd) lines.push(`WORKDIR ${posix(workdir, step.cwd)}`);
    lines.push(`RUN ${command(step)}`);
    if (step.cwd) lines.push(`WORKDIR ${workdir}`);
  }
  return lines;
}

/**
 * Dockerfile for a driver-agnostic plan (ADR-0012): the plan's runtime image, its install and
 * build steps, and its start command. Static sites are built, then served by nginx.
 */
export function generateDockerfile(plan: Plan): GeneratedDockerfile {
  const workdir = posix(APP_ROOT, plan.workdir || ".");
  const header = [
    "# syntax=docker/dockerfile:1",
    "# Generated by SelfHost Helper from the app's plan.",
  ];
  const steps = [...plan.install, ...plan.build];

  if (!plan.start && plan.staticOutput !== undefined) {
    const output = posix(workdir, plan.staticOutput);
    if (steps.length === 0) {
      return {
        dockerfile: [
          ...header,
          `FROM ${STATIC_IMAGE}`,
          `COPY ${posix(plan.workdir || ".", plan.staticOutput)} ${STATIC_ROOT}`,
          "EXPOSE 80",
          "",
        ].join("\n"),
        fixedPort: 80,
      };
    }
    return {
      dockerfile: [
        ...header,
        `FROM ${baseImage(plan.runtime, plan.packageManager)} AS build`,
        `WORKDIR ${APP_ROOT}`,
        "COPY . .",
        ...packageManagerSetup(plan, workdir),
        ...(workdir === APP_ROOT ? [] : [`WORKDIR ${workdir}`]),
        ...stepLines(workdir, steps),
        "",
        `FROM ${STATIC_IMAGE}`,
        `COPY --from=build ${output} ${STATIC_ROOT}`,
        "EXPOSE 80",
        "",
      ].join("\n"),
      fixedPort: 80,
    };
  }

  if (!plan.start) throw new Error("The plan has no start command and no static files to serve");
  // `${HOST}`/`${PORT}` in the start command: bind every interface on a known port.
  const placeholders = usesPlaceholders(plan.start.args);
  const port = plan.ports[0]?.target ?? PLACEHOLDER_PORT;
  const start: Step = placeholders
    ? {
        ...plan.start,
        args: fillPlaceholders(plan.start.args, { host: "0.0.0.0", port: String(port) }),
      }
    : plan.start;
  return {
    dockerfile: [
      ...header,
      `FROM ${baseImage(plan.runtime, plan.packageManager)}`,
      `WORKDIR ${APP_ROOT}`,
      "COPY . .",
      ...packageManagerSetup(plan, workdir),
      ...(workdir === APP_ROOT ? [] : [`WORKDIR ${workdir}`]),
      ...stepLines(workdir, steps),
      ...(plan.runtime?.name === "node" ? ["ENV NODE_ENV=production"] : []),
      ...(plan.start.cwd ? [`WORKDIR ${posix(workdir, plan.start.cwd)}`] : []),
      ...(placeholders ? [`EXPOSE ${port}`] : []),
      `CMD ${command(start)}`,
      "",
    ].join("\n"),
    ...(placeholders && { fixedPort: port }),
  };
}
