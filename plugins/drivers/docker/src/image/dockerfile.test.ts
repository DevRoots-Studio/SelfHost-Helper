import type { Plan } from "@selfhost/domain";
import { describe, expect, it } from "vitest";
import { parseLogLine, parseSize, parseState, parseStats, statsContainerId } from "../cli/parse.js";
import {
  DEFAULT_DOCKERIGNORE,
  baseImage,
  generateDockerfile,
  DOCKER_COMPOSER_VERSION,
} from "./dockerfile.js";

const plan = (over: Partial<Plan> = {}): Plan => ({
  detector: "node",
  confidence: 1,
  runtime: { name: "node", version: "22", source: "managed" },
  packageManager: "pnpm@9.12.0",
  install: [{ command: "pnpm", args: ["install", "--frozen-lockfile"] }],
  build: [{ command: "pnpm", args: ["run", "build"] }],
  start: { command: "node", args: ["server.js"] },
  workdir: "",
  ports: [{ name: "http", protocol: "http" }],
  env: [],
  notes: [],
  ...over,
});

describe("generateDockerfile", () => {
  it("turns a Node plan into an image with exec-form steps", () => {
    const { dockerfile, fixedPort } = generateDockerfile(plan());
    expect(fixedPort).toBeUndefined();
    expect(dockerfile).toContain("FROM node:22-slim");
    expect(dockerfile).toContain('RUN ["npm","install","--global","--force","pnpm@9.12.0"]');
    expect(dockerfile).toContain('RUN ["pnpm","install","--frozen-lockfile"]');
    expect(dockerfile).toContain("ENV NODE_ENV=production");
    expect(dockerfile.trimEnd().split("\n").at(-1)).toBe('CMD ["node","server.js"]');
  });

  it("turns a Python plan into an image with uv and its .venv on PATH", () => {
    const { dockerfile, fixedPort } = generateDockerfile(
      plan({
        detector: "python",
        runtime: { name: "python", version: "3.12", source: "managed" },
        packageManager: "uv",
        install: [
          { command: "uv", args: ["venv", "--allow-existing", ".venv"] },
          { command: "uv", args: ["pip", "install", "-r", "requirements.txt"] },
        ],
        build: [],
        start: { command: "uvicorn", args: ["main:app", "--host", "${HOST}", "--port", "${PORT}"] },
        workdir: "api",
      }),
    );
    // The port is an argument, so the container listens on a fixed one.
    expect(fixedPort).toBe(8000);
    const lines = dockerfile.split("\n");
    expect(lines).toContain("FROM python:3.12-slim");
    expect(lines).toContain('RUN ["pip","install","--no-cache-dir","uv==0.12.24"]');
    expect(dockerfile).toContain("VIRTUAL_ENV=/app/api/.venv PATH=/app/api/.venv/bin:$PATH");
    expect(lines).toContain('RUN ["uv","pip","install","-r","requirements.txt"]');
    expect(lines).toContain("EXPOSE 8000");
    expect(dockerfile).not.toContain("NODE_ENV");
    expect(lines.filter(Boolean).at(-1)).toBe(
      'CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8000"]',
    );
    // A port the plan names wins over the default.
    const custom = generateDockerfile(
      plan({
        runtime: { name: "python", version: "3.12", source: "managed" },
        start: { command: "gunicorn", args: ["app:app", "--bind", "${HOST}:${PORT}"] },
        ports: [{ name: "web", target: 5000, protocol: "http" }],
      }),
    );
    expect(custom.fixedPort).toBe(5000);
    expect(custom.dockerfile).toContain('CMD ["gunicorn","app:app","--bind","0.0.0.0:5000"]');
  });

  it("builds a Go plan in the golang image and runs the binary it made", () => {
    const { dockerfile, fixedPort } = generateDockerfile(
      plan({
        detector: "go",
        runtime: { name: "go", version: "1.23.4", source: "managed" },
        packageManager: undefined,
        install: [{ command: "go", args: ["mod", "download"] }],
        build: [{ command: "go", args: ["build", "-o", ".selfhost/bin/", "./cmd/api"] }],
        start: { command: "./.selfhost/bin/api", args: [] },
      }),
    );
    expect(fixedPort).toBeUndefined();
    const lines = dockerfile.split("\n");
    expect(lines).toContain("FROM golang:1.23.4");
    expect(lines).toContain('RUN ["go","mod","download"]');
    expect(lines).toContain('RUN ["go","build","-o",".selfhost/bin/","./cmd/api"]');
    expect(lines.filter(Boolean).at(-1)).toBe('CMD ["./.selfhost/bin/api"]');
    expect(DEFAULT_DOCKERIGNORE.split("\n")).toContain(".selfhost");
  });

  it("builds Java in the Maven or Gradle image for the plan's tool and JDK", () => {
    const spring = generateDockerfile(
      plan({
        detector: "java",
        runtime: { name: "java", version: "17", source: "managed" },
        packageManager: "maven@3.9.9",
        install: [],
        build: [{ command: "mvn", args: ["-B", "-DskipTests", "package"] }],
        start: {
          command: "java",
          args: ["-jar", "target/app-1.0.jar", "--server.port=${PORT}", "--server.address=${HOST}"],
        },
      }),
    );
    const lines = spring.dockerfile.split("\n");
    expect(lines).toContain("FROM docker.io/library/maven:3.9.9-eclipse-temurin-17");
    expect(lines).toContain('RUN ["mvn","-B","-DskipTests","package"]');
    expect(spring.fixedPort).toBe(8000);
    expect(lines.filter(Boolean).at(-1)).toBe(
      'CMD ["java","-jar","target/app-1.0.jar","--server.port=8000","--server.address=0.0.0.0"]',
    );
    expect(baseImage({ name: "java", version: "21", source: "managed" }, "gradle@8.14.3")).toBe(
      "docker.io/library/gradle:8.14.3-jdk21",
    );
    expect(baseImage({ name: "java", version: "21", source: "managed" })).toBe(
      "docker.io/library/eclipse-temurin:21-jdk",
    );
  });

  it("builds .NET in the SDK image for the plan's channel or pinned SDK", () => {
    const api = generateDockerfile(
      plan({
        detector: "dotnet",
        runtime: { name: "dotnet", version: "8.0", source: "managed" },
        install: [{ command: "dotnet", args: ["restore", "Api.csproj"] }],
        build: [
          {
            command: "dotnet",
            args: [
              "publish",
              "Api.csproj",
              "-c",
              "Release",
              "-o",
              ".selfhost/publish",
              "--no-restore",
            ],
          },
        ],
        start: {
          command: "dotnet",
          args: [".selfhost/publish/Api.dll", "--urls", "http://${HOST}:${PORT}"],
        },
      }),
    );
    const lines = api.dockerfile.split("\n");
    expect(lines).toContain("FROM mcr.microsoft.com/dotnet/sdk:8.0");
    expect(lines).toContain('RUN ["dotnet","restore","Api.csproj"]');
    expect(lines.filter(Boolean).at(-1)).toBe(
      'CMD ["dotnet",".selfhost/publish/Api.dll","--urls","http://0.0.0.0:8000"]',
    );
    expect(baseImage({ name: "dotnet", version: "9.0.100", source: "managed" })).toBe(
      "mcr.microsoft.com/dotnet/sdk:9.0.100",
    );
    expect(DEFAULT_DOCKERIGNORE.split("\n")).toContain("**/obj");
  });

  it("builds Rust apps in the rust image for the plan's toolchain", () => {
    const app = generateDockerfile(
      plan({
        detector: "rust",
        runtime: { name: "rust", version: "stable", source: "managed", flexible: true },
        packageManager: "cargo",
        install: [{ command: "cargo", args: ["fetch", "--locked"] }],
        build: [
          {
            command: "cargo",
            args: [
              "build",
              "--release",
              "--locked",
              "--target-dir",
              ".selfhost/target",
              "--bin",
              "api",
            ],
          },
        ],
        start: { command: "./.selfhost/target/release/api", args: [] },
      }),
    );
    const lines = app.dockerfile.split("\n");
    expect(lines).toContain("FROM docker.io/library/rust:1");
    expect(lines).toContain('RUN ["cargo","fetch","--locked"]');
    expect(lines.filter(Boolean).at(-1)).toBe('CMD ["./.selfhost/target/release/api"]');
    const rust = (version: string) => baseImage({ name: "rust", version, source: "managed" });
    expect(rust("1.82.0")).toBe("docker.io/library/rust:1.82.0");
    expect(rust("1.82")).toBe("docker.io/library/rust:1.82");
    expect(rust("nightly-2026-01-15")).toBe("docker.io/rustlang/rust:nightly");
    expect(rust("beta")).toBe("docker.io/library/rust:1");
  });

  it("installs packages with Composer in the PHP CLI image", () => {
    const app = generateDockerfile(
      plan({
        detector: "php",
        runtime: { name: "php", version: "8.4", source: "managed" },
        packageManager: "composer",
        install: [{ command: "composer", args: ["install", "--no-interaction"] }],
        start: { command: "php", args: ["-S", "${HOST}:${PORT}", "-t", "public"] },
      }),
    );
    const lines = app.dockerfile.split("\n");
    expect(lines).toContain("FROM docker.io/library/php:8.4-cli");
    // Composer at the version the native runtime pins, with what it needs to fetch packages.
    expect(lines).toContain(
      `COPY --from=docker.io/library/composer:${DOCKER_COMPOSER_VERSION} /usr/bin/composer /usr/local/bin/composer`,
    );
    expect(app.dockerfile).toContain("apt-get install -y --no-install-recommends git unzip");
    expect(lines).toContain('RUN ["composer","install","--no-interaction"]');
    expect(lines.filter(Boolean).at(-1)).toBe('CMD ["php","-S","0.0.0.0:8000","-t","public"]');
  });

  it("installs gems with Bundler in the full Ruby image", () => {
    const app = generateDockerfile(
      plan({
        detector: "ruby",
        runtime: { name: "ruby", version: "3.3.4", source: "managed" },
        install: [{ command: "bundle", args: ["install"] }],
        start: {
          command: "bundle",
          args: ["exec", "puma", "--bind", "tcp://${HOST}:${PORT}", "config.ru"],
        },
      }),
    );
    const lines = app.dockerfile.split("\n");
    // The full image, not -slim: native gems need its compiler.
    expect(lines).toContain("FROM docker.io/library/ruby:3.3.4");
    expect(lines).toContain('RUN ["bundle","install"]');
    expect(lines.filter(Boolean).at(-1)).toBe(
      'CMD ["bundle","exec","puma","--bind","tcp://0.0.0.0:8000","config.ru"]',
    );
    // Gems installed on the host (maybe for another OS) stay out of the image.
    expect(DEFAULT_DOCKERIGNORE.split("\n")).toEqual(
      expect.arrayContaining(["vendor/bundle", ".bundle"]),
    );
  });

  it("keeps arguments literal: no shell expansion", () => {
    const { dockerfile } = generateDockerfile(
      plan({ start: { command: "node", args: ["-e", 'console.log("$HOME && rm -rf /")'] } }),
    );
    expect(dockerfile).toContain('CMD ["node","-e","console.log(\\"$HOME && rm -rf /\\")"]');
  });

  it("follows the plan's workdir and step folders", () => {
    const { dockerfile } = generateDockerfile(
      plan({
        workdir: "apps\\web",
        build: [{ command: "pnpm", args: ["build"], cwd: "packages/ui" }],
        start: { command: "node", args: ["index.js"], cwd: "dist" },
      }),
    );
    const lines = dockerfile.split("\n");
    expect(lines).toContain("WORKDIR /app/apps/web");
    expect(lines).toContain("WORKDIR /app/apps/web/packages/ui");
    expect(lines).toContain("WORKDIR /app/apps/web/dist");
  });

  it("builds static sites, then serves them with nginx", () => {
    const built = generateDockerfile(plan({ start: undefined, staticOutput: "dist" }));
    expect(built.fixedPort).toBe(80);
    expect(built.dockerfile).toContain("FROM node:22-slim AS build");
    expect(built.dockerfile).toContain("COPY --from=build /app/dist /usr/share/nginx/html");

    const plain = generateDockerfile(
      plan({
        runtime: undefined,
        install: [],
        build: [],
        start: undefined,
        staticOutput: "public",
      }),
    );
    expect(plain.dockerfile).not.toContain("AS build");
    expect(plain.dockerfile).toContain("COPY public /usr/share/nginx/html");
  });

  it("picks images per runtime and refuses what it can't build", () => {
    expect(baseImage({ name: "python", version: "3.12", source: "managed" })).toBe(
      "python:3.12-slim",
    );
    expect(baseImage({ name: "bun", version: "1.1", source: "managed" })).toBe("oven/bun:1.1-slim");
    expect(baseImage({ name: "ghcr.io/acme/app", version: "1.0", source: "image" })).toBe(
      "ghcr.io/acme/app:1.0",
    );
    expect(() => baseImage({ name: "cobol", version: "1", source: "managed" })).toThrow(/cobol/);
    expect(() => generateDockerfile(plan({ start: undefined }))).toThrow(/no start command/);
  });
});

describe("docker output parsing", () => {
  it("maps container states", () => {
    expect(parseState('{"Status":"running"}')).toBe("running");
    expect(parseState('{"Status":"running","Health":{"Status":"unhealthy"}}')).toBe("degraded");
    expect(parseState('{"Status":"restarting"}')).toBe("starting");
    expect(parseState('{"Status":"exited","ExitCode":0}')).toBe("stopped");
    expect(parseState('{"Status":"exited","ExitCode":137}')).toBe("crashed");
    expect(parseState("garbage")).toBe("unknown");
  });

  it("reads stats, leaving unknown values out instead of zero", () => {
    expect(parseStats('{"CPUPerc":"12.50%","MemUsage":"64MiB / 1.944GiB","PIDs":"7"}', 5)).toEqual({
      ts: 5,
      cpuPercent: 12.5,
      memoryBytes: 64 * 1024 ** 2,
      processCount: 7,
    });
    expect(parseStats('{"CPUPerc":"--","MemUsage":"-- / --","PIDs":"--"}', 5)).toEqual({ ts: 5 });
    // Podman's docker command: numbers, and the id under ContainerID.
    const podman =
      '{"ContainerID":"eed4f187bdab3bd5","CPU":1.41,"MemUsage":9949184,"MemLimit":16418013184,"PIDs":7}';
    expect(parseStats(podman, 5)).toEqual({
      ts: 5,
      cpuPercent: 1.41,
      memoryBytes: 9949184,
      processCount: 7,
    });
    expect(statsContainerId(podman)).toBe("eed4f187bdab3bd5");
    expect(statsContainerId('{"ID":"abc123","CPUPerc":"1%"}')).toBe("abc123");
    expect(statsContainerId("not json")).toBeUndefined();
    expect(parseSize("1.5GB")).toBe(1.5e9);
    expect(parseSize("??")).toBeUndefined();
  });

  it("splits timestamps off log lines", () => {
    expect(parseLogLine("2026-11-28T10:00:00.123456789Z listening on 3000", "stdout")).toEqual({
      ts: Date.parse("2026-11-28T10:00:00.123Z"),
      stream: "stdout",
      text: "listening on 3000",
    });
    expect(parseLogLine("", "stderr")).toBeUndefined();
  });
});
