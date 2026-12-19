import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { Plan } from "@selfhost/domain";
import type { DriverContext, ResourceSample } from "@selfhost/plugin-sdk";
import { afterAll, describe, expect, it } from "vitest";
import { createDockerCli } from "./cli/docker-cli.js";
import { DockerDriver, imageName } from "./docker-driver.js";

/**
 * Runs against a real Docker engine (the Linux CI runner has one), pulling real images: with the
 * other tests that download (SELFHOST_NETWORK_TESTS=1), and only where Docker runs.
 */
const hasDocker =
  process.env.SELFHOST_NETWORK_TESTS === "1" &&
  process.platform === "linux" &&
  spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { timeout: 15_000 })
    .status === 0;

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((r) => server.close(r));
  return port;
}

describe.runIf(hasDocker)("DockerDriver with a real Docker engine", () => {
  const serviceId = `it-${process.pid}-${Date.now()}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-docker-it-"));
  const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });

  const pyServiceId = `${serviceId}-py`;
  const goServiceId = `${serviceId}-go`;
  const javaServiceId = `${serviceId}-java`;
  const dotnetServiceId = `${serviceId}-dotnet`;
  const rubyServiceId = `${serviceId}-ruby`;
  const phpServiceId = `${serviceId}-php`;
  const rustServiceId = `${serviceId}-rust`;

  afterAll(() => {
    docker(
      "rm",
      "--force",
      `selfhost-${serviceId}`,
      `selfhost-${pyServiceId}`,
      `selfhost-${goServiceId}`,
      `selfhost-${javaServiceId}`,
      `selfhost-${dotnetServiceId}`,
      `selfhost-${rubyServiceId}`,
      `selfhost-${phpServiceId}`,
      `selfhost-${rustServiceId}`,
    );
    docker(
      "image",
      "rm",
      "--force",
      imageName(serviceId, "d1"),
      imageName(pyServiceId, "d1"),
      imageName(goServiceId, "d1"),
      imageName(javaServiceId, "d1"),
      imageName(dotnetServiceId, "d1"),
      imageName(rubyServiceId, "d1"),
      imageName(phpServiceId, "d1"),
      imageName(rustServiceId, "d1"),
    );
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("builds, runs with limits, serves, reports and stops an app", async () => {
    fs.writeFileSync(
      path.join(root, "server.js"),
      `require("http").createServer((q, s) => s.end("hello from " + process.env.GREETING))
        .listen(Number(process.env.PORT), () => console.log("listening on " + process.env.PORT));`,
    );
    const plan: Plan = {
      detector: "node",
      confidence: 1,
      runtime: { name: "node", version: "22", source: "managed" },
      install: [],
      build: [],
      start: { command: "node", args: ["server.js"] },
      workdir: "",
      ports: [{ name: "http", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const log: string[] = [];
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId,
      deploymentId: "d1",
      sourceRoot: root,
      env: { PORT: String(port), GREETING: "a container" },
      restartPolicy: "never",
      logDir: root,
      signal: controller.signal,
      log: (line) => log.push(line),
    };
    const driver = new DockerDriver({ cli: createDockerCli(), statsIntervalMs: 200 });

    const artifact = await driver.prepare(ctx, plan);
    const handle = await driver.start(ctx, artifact, { cpus: 0.5, memoryBytes: 128 * 1024 ** 2 });

    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    expect(body).toBe("hello from a container");
    expect(await driver.status(ctx, handle)).toBe("running");

    // The limits are the container's own (ADR-0030).
    const limits = docker(
      "inspect",
      "--format",
      "{{.HostConfig.Memory}} {{.HostConfig.NanoCpus}}",
      handle.ref,
    );
    expect(limits.stdout.trim()).toBe(`${128 * 1024 ** 2} 500000000`);

    const samples: ResourceSample[] = [];
    for await (const sample of driver.stats(ctx, handle)) {
      samples.push(sample);
      break;
    }
    expect(samples[0]!.memoryBytes).toBeGreaterThan(0);

    const logs = [];
    for await (const chunk of driver.logs(ctx, handle)) logs.push(chunk.text);
    expect(logs).toContain(`listening on ${port}`);
    expect(await driver.reconcile(ctx)).toContainEqual(handle);
    const all = await driver.sampleAll(ctx);
    expect(all.get(ctx.serviceId)).toMatchObject({ status: "running", restarts: 0 });
    expect(all.get(ctx.serviceId)!.memoryBytes).toBeGreaterThan(0);
    expect(all.get(ctx.serviceId)!.startedAt).toBeGreaterThan(Date.now() - 300_000);
    expect((await driver.statuses(ctx)).get(ctx.serviceId)).toBe("running");

    await driver.stop(ctx, handle, { graceMs: 2000 });
    expect(["stopped", "crashed"]).toContain(await driver.status(ctx, handle));
    controller.abort();
  }, 300_000);

  it("builds a Python app with uv and serves it on the port its command names", async () => {
    const app = path.join(root, "py");
    fs.mkdirSync(app);
    fs.writeFileSync(path.join(app, "requirements.txt"), "six==1.16.0\n");
    fs.writeFileSync(
      path.join(app, "main.py"),
      [
        "import sys, six",
        "from http.server import BaseHTTPRequestHandler, HTTPServer",
        "class Hello(BaseHTTPRequestHandler):",
        "    def do_GET(self):",
        "        self.send_response(200); self.end_headers()",
        "        self.wfile.write(('six %s in %s' % (six.__version__, sys.prefix)).encode())",
        "print('listening on', sys.argv[2])",
        "HTTPServer((sys.argv[1], int(sys.argv[2])), Hello).serve_forever()",
      ].join("\n"),
    );
    const plan: Plan = {
      detector: "python",
      confidence: 1,
      runtime: { name: "python", version: "3.12", source: "managed" },
      packageManager: "uv",
      install: [
        { command: "uv", args: ["venv", "--allow-existing", ".venv"] },
        { command: "uv", args: ["pip", "install", "-r", "requirements.txt"] },
      ],
      build: [],
      start: { command: "python", args: ["main.py", "${HOST}", "${PORT}"] },
      workdir: "",
      ports: [{ name: "web", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId: pyServiceId,
      deploymentId: "d1",
      sourceRoot: app,
      env: { PORT: String(port) },
      restartPolicy: "never",
      logDir: app,
      signal: controller.signal,
      log: () => {},
    };
    const driver = new DockerDriver({ cli: createDockerCli() });
    const handle = await driver.start(ctx, await driver.prepare(ctx, plan));
    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    // Installed into the app's .venv, listening on the image's fixed port behind the host's.
    expect(body).toBe("six 1.16.0 in /app/.venv");
    const logs = [];
    for await (const chunk of driver.logs(ctx, handle)) logs.push(chunk.text);
    expect(logs).toContain("listening on 8000");
    await driver.stop(ctx, handle, { graceMs: 2000 });
    controller.abort();
  }, 600_000);

  it("builds a Go app with the golang image and runs its binary", async () => {
    const app = path.join(root, "go");
    fs.mkdirSync(path.join(app, ".selfhost", "bin"), { recursive: true });
    // A stale host build must not reach the image (.dockerignore).
    fs.writeFileSync(path.join(app, ".selfhost", "bin", "hello"), "not a linux binary");
    fs.writeFileSync(path.join(app, "go.mod"), "module example.com/hello\n\ngo 1.26\n");
    fs.writeFileSync(
      path.join(app, "main.go"),
      [
        "package main",
        'import ("fmt"; "net/http"; "os"; "runtime")',
        "func main() {",
        '  http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, "go ", runtime.Version()) })',
        '  fmt.Println("listening on", os.Getenv("PORT"))',
        '  http.ListenAndServe(":"+os.Getenv("PORT"), nil)',
        "}",
      ].join("\n"),
    );
    const plan: Plan = {
      detector: "go",
      confidence: 1,
      runtime: { name: "go", version: "1.26", source: "managed" },
      install: [{ command: "go", args: ["mod", "download"] }],
      build: [{ command: "go", args: ["build", "-o", ".selfhost/bin/", "."] }],
      start: { command: "./.selfhost/bin/hello", args: [] },
      workdir: "",
      ports: [{ name: "web", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId: goServiceId,
      deploymentId: "d1",
      sourceRoot: app,
      env: { PORT: String(port) },
      restartPolicy: "never",
      logDir: app,
      signal: controller.signal,
      log: () => {},
    };
    const driver = new DockerDriver({ cli: createDockerCli() });
    const handle = await driver.start(ctx, await driver.prepare(ctx, plan));
    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    expect(body).toMatch(/^go go1\.26/);
    await driver.stop(ctx, handle, { graceMs: 2000 });
    controller.abort();
  }, 600_000);

  it("builds a Maven app in the maven image and runs its jar", async () => {
    const app = path.join(root, "java");
    fs.mkdirSync(path.join(app, "src", "main", "java", "demo"), { recursive: true });
    fs.writeFileSync(
      path.join(app, "pom.xml"),
      [
        "<project>",
        "  <modelVersion>4.0.0</modelVersion>",
        "  <groupId>demo</groupId><artifactId>hello</artifactId><version>1.0</version>",
        "  <properties><maven.compiler.release>21</maven.compiler.release></properties>",
        "  <build><plugins><plugin><artifactId>maven-jar-plugin</artifactId><version>3.4.2</version>",
        "    <configuration><archive><manifest><mainClass>demo.Main</mainClass></manifest></archive></configuration>",
        "  </plugin></plugins></build>",
        "</project>",
      ].join("\n"),
    );
    fs.writeFileSync(
      path.join(app, "src", "main", "java", "demo", "Main.java"),
      [
        "package demo;",
        "import com.sun.net.httpserver.HttpServer;",
        "import java.net.InetSocketAddress;",
        "public class Main {",
        "  public static void main(String[] a) throws Exception {",
        '    HttpServer s = HttpServer.create(new InetSocketAddress(Integer.parseInt(System.getenv("PORT"))), 0);',
        '    s.createContext("/", x -> { byte[] b = ("java " + Runtime.version().feature()).getBytes(); x.sendResponseHeaders(200, b.length); x.getResponseBody().write(b); x.close(); });',
        "    s.start();",
        "  }",
        "}",
      ].join("\n"),
    );
    const plan: Plan = {
      detector: "java",
      confidence: 1,
      runtime: { name: "java", version: "21", source: "managed" },
      packageManager: "maven@3.9.11",
      install: [],
      build: [{ command: "mvn", args: ["-B", "-DskipTests", "package"] }],
      start: { command: "java", args: ["-jar", "target/hello-1.0.jar"] },
      workdir: "",
      ports: [{ name: "web", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId: javaServiceId,
      deploymentId: "d1",
      sourceRoot: app,
      env: { PORT: String(port) },
      restartPolicy: "never",
      logDir: app,
      signal: controller.signal,
      log: () => {},
    };
    const driver = new DockerDriver({ cli: createDockerCli() });
    const handle = await driver.start(ctx, await driver.prepare(ctx, plan));
    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    expect(body).toBe("java 21");
    await driver.stop(ctx, handle, { graceMs: 2000 });
    controller.abort();
  }, 900_000);

  it("publishes an ASP.NET Core app in the .NET SDK image and runs it", async () => {
    const app = path.join(root, "dotnet");
    fs.mkdirSync(path.join(app, "obj"), { recursive: true });
    // The host's restore state, which the image must not use.
    fs.writeFileSync(path.join(app, "obj", "project.assets.json"), "{ not json");
    fs.writeFileSync(
      path.join(app, "Hello.csproj"),
      '<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFramework>net8.0</TargetFramework><ImplicitUsings>enable</ImplicitUsings></PropertyGroup></Project>',
    );
    fs.writeFileSync(
      path.join(app, "Program.cs"),
      [
        "var app = WebApplication.CreateBuilder(args).Build();",
        'app.MapGet("/", () => $"dotnet {Environment.Version.Major}");',
        "app.Run();",
      ].join("\n"),
    );
    const plan: Plan = {
      detector: "dotnet",
      confidence: 1,
      runtime: { name: "dotnet", version: "8.0", source: "managed" },
      install: [{ command: "dotnet", args: ["restore", "Hello.csproj"] }],
      build: [
        {
          command: "dotnet",
          args: [
            "publish",
            "Hello.csproj",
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
        args: [".selfhost/publish/Hello.dll", "--urls", "http://${HOST}:${PORT}"],
      },
      workdir: "",
      ports: [{ name: "web", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId: dotnetServiceId,
      deploymentId: "d1",
      sourceRoot: app,
      env: { PORT: String(port) },
      restartPolicy: "never",
      logDir: app,
      signal: controller.signal,
      log: () => {},
    };
    const driver = new DockerDriver({ cli: createDockerCli() });
    const handle = await driver.start(ctx, await driver.prepare(ctx, plan));
    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    expect(body).toBe("dotnet 8");
    await driver.stop(ctx, handle, { graceMs: 2000 });
    controller.abort();
  }, 900_000);

  it("installs gems in the Ruby image and runs a Rack app with Puma", async () => {
    const app = path.join(root, "ruby");
    // Gems installed on the host, which the image must not use.
    fs.mkdirSync(path.join(app, "vendor", "bundle"), { recursive: true });
    fs.writeFileSync(path.join(app, "vendor", "bundle", "broken.rb"), "raise 'host gems'");
    fs.writeFileSync(
      path.join(app, "Gemfile"),
      'source "https://rubygems.org"\ngem "rack", "3.1.8"\ngem "puma", "6.4.3"\n',
    );
    fs.writeFileSync(
      path.join(app, "config.ru"),
      'run ->(env) { [200, {}, ["ruby #{RUBY_VERSION[0, 3]}"]] }\n',
    );
    const plan: Plan = {
      detector: "ruby",
      confidence: 1,
      runtime: { name: "ruby", version: "3.4", source: "managed" },
      packageManager: "bundler",
      install: [{ command: "bundle", args: ["install"] }],
      build: [],
      start: {
        command: "bundle",
        args: ["exec", "puma", "--bind", "tcp://${HOST}:${PORT}", "config.ru"],
      },
      workdir: "",
      ports: [{ name: "web", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId: rubyServiceId,
      deploymentId: "d1",
      sourceRoot: app,
      env: { PORT: String(port) },
      restartPolicy: "never",
      logDir: app,
      signal: controller.signal,
      log: () => {},
    };
    const driver = new DockerDriver({ cli: createDockerCli() });
    const handle = await driver.start(ctx, await driver.prepare(ctx, plan));
    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    expect(body).toBe("ruby 3.4");
    await driver.stop(ctx, handle, { graceMs: 2000 });
    controller.abort();
  }, 900_000);

  it("installs packages with Composer in the PHP image and serves the app", async () => {
    const app = path.join(root, "php");
    fs.mkdirSync(path.join(app, "public"), { recursive: true });
    fs.writeFileSync(
      path.join(app, "composer.json"),
      JSON.stringify({ require: { "psr/log": "3.0.2" } }),
    );
    fs.writeFileSync(
      path.join(app, "public", "index.php"),
      "<?php require __DIR__ . '/../vendor/autoload.php'; echo 'php ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . (interface_exists(Psr\\Log\\LoggerInterface::class) ? ' with psr/log' : '');\n",
    );
    const plan: Plan = {
      detector: "php",
      confidence: 1,
      runtime: { name: "php", version: "8.4", source: "managed" },
      packageManager: "composer",
      install: [{ command: "composer", args: ["install", "--no-interaction", "--prefer-dist"] }],
      build: [],
      start: { command: "php", args: ["-S", "${HOST}:${PORT}", "-t", "public"] },
      workdir: "",
      ports: [{ name: "web", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId: phpServiceId,
      deploymentId: "d1",
      sourceRoot: app,
      env: { PORT: String(port) },
      restartPolicy: "never",
      logDir: app,
      signal: controller.signal,
      log: () => {},
    };
    const driver = new DockerDriver({ cli: createDockerCli() });
    const handle = await driver.start(ctx, await driver.prepare(ctx, plan));
    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    expect(body).toBe("php 8.4 with psr/log");
    await driver.stop(ctx, handle, { graceMs: 2000 });
    controller.abort();
  }, 900_000);

  it("builds a Rust program in the rust image and runs its release binary", async () => {
    const app = path.join(root, "rust");
    fs.mkdirSync(path.join(app, "src"), { recursive: true });
    fs.writeFileSync(
      path.join(app, "Cargo.toml"),
      '[package]\nname = "hello"\nversion = "0.1.0"\nedition = "2021"\n',
    );
    fs.writeFileSync(
      path.join(app, "src", "main.rs"),
      [
        "use std::io::{Read, Write};",
        "fn main() {",
        '    let port = std::env::var("PORT").unwrap();',
        '    let listener = std::net::TcpListener::bind(format!("0.0.0.0:{port}")).unwrap();',
        "    for stream in listener.incoming() {",
        "        let mut s = stream.unwrap();",
        "        let _ = s.read(&mut [0u8; 1024]);",
        '        let _ = s.write_all(b"HTTP/1.1 200 OK\\r\\ncontent-length: 4\\r\\nconnection: close\\r\\n\\r\\nrust");',
        "    }",
        "}",
        "",
      ].join("\n"),
    );
    const plan: Plan = {
      detector: "rust",
      confidence: 1,
      runtime: { name: "rust", version: "stable", source: "managed" },
      packageManager: "cargo",
      install: [{ command: "cargo", args: ["fetch"] }],
      build: [
        {
          command: "cargo",
          args: ["build", "--release", "--target-dir", ".selfhost/target", "--bin", "hello"],
        },
      ],
      start: { command: "./.selfhost/target/release/hello", args: [] },
      workdir: "",
      ports: [{ name: "web", protocol: "http" }],
      env: [],
      notes: [],
    };
    const port = await freePort();
    const controller = new AbortController();
    const ctx: DriverContext = {
      workspaceId: "ws-it",
      serviceId: rustServiceId,
      deploymentId: "d1",
      sourceRoot: app,
      env: { PORT: String(port) },
      restartPolicy: "never",
      logDir: app,
      signal: controller.signal,
      log: () => {},
    };
    const driver = new DockerDriver({ cli: createDockerCli() });
    const handle = await driver.start(ctx, await driver.prepare(ctx, plan));
    let body = "";
    for (let i = 0; i < 60 && !body; i++) {
      body = await fetch(`http://127.0.0.1:${port}`)
        .then((r) => r.text())
        .catch(() => "");
      if (!body) await new Promise((r) => setTimeout(r, 500));
    }
    expect(body).toBe("rust");
    await driver.stop(ctx, handle, { graceMs: 2000 });
    controller.abort();
  }, 900_000);
});
