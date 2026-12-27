import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ORPCError } from "@orpc/server";
import type { Plan, Project, SessionOutput } from "@selfhost/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startTestDaemon, type TestDaemon } from "../../testing/test-daemon.js";

// Real daemon + real supervisor + real app processes. Node downloads are pointed at a dead mirror
// so the runtime falls back to the test's own Node (no network in tests).
const device = { name: "Laptop", platform: process.platform };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-projects-e2e-"));

function folder(name: string, files: Record<string, string>): string {
  const root = path.join(tmp, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}

const SERVER = `
const http = require("http");
console.log("token is " + process.env.API_TOKEN);
http.createServer((req, res) => res.end("hello " + process.env.GREETING)).listen(process.env.PORT);
`;

const nodePlan = (overrides: Partial<Plan> = {}): Plan => ({
  detector: "node",
  confidence: 0.8,
  runtime: { name: "node", version: process.versions.node, source: "managed" },
  install: [],
  build: [],
  start: { command: "node", args: ["server.js"] },
  workdir: ".",
  ports: [{ name: "web", protocol: "http" }],
  env: [{ key: "GREETING", required: true, secret: false }],
  notes: [],
  ...overrides,
});

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return "OK";
  } catch (error) {
    if (error instanceof ORPCError) return error.code;
    throw error;
  }
}

const JAVA_SERVER = [
  "package demo;",
  "",
  "import com.sun.net.httpserver.HttpServer;",
  "import java.net.InetSocketAddress;",
  "",
  "public class Main {",
  "  public static void main(String[] args) throws Exception {",
  '    int port = Integer.parseInt(System.getenv("PORT"));',
  '    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);',
  '    server.createContext("/", exchange -> {',
  '      byte[] body = ("hello from java " + System.getProperty("java.specification.version") + " via " + System.getProperty("java.home")).getBytes();',
  "      exchange.sendResponseHeaders(200, body.length);",
  "      exchange.getResponseBody().write(body);",
  "      exchange.close();",
  "    });",
  "    server.start();",
  '    System.out.println("listening on " + port);',
  "  }",
  "}",
  "",
].join("\n");

describe("projects (end to end)", () => {
  let daemon: TestDaemon;
  let owner: SessionOutput;
  let developer: SessionOutput;
  const as = (s: SessionOutput) => daemon.client(s.accessToken);

  /** Poll until the project's only service matches, or fail with what we saw. */
  async function waitFor(projectId: string, pred: (p: Project) => boolean): Promise<Project> {
    let last: Project | undefined;
    for (let i = 0; i < 150; i++) {
      last = await as(owner).projects.get({ id: projectId });
      if (pred(last)) return last;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`Timed out; last state ${JSON.stringify(last?.services[0]?.latestDeployment)}`);
  }
  const service = (p: Project) => p.services[0]!;

  beforeAll(async () => {
    process.env.SELFHOST_NODE_MIRROR = "http://127.0.0.1:9";
    daemon = await startTestDaemon("pipe");
    const { setupCode } = await daemon.client().auth.setupStatus();
    owner = await daemon
      .client()
      .auth.redeemSetup({ code: setupCode!, displayName: "Owner", device });
    const roles = await as(owner).roles.list();
    const invite = await as(owner).invites.create({
      roleIds: [roles.find((r) => r.name === "Developer")!.id],
      expiresInHours: 1,
    });
    developer = await daemon
      .client()
      .invites.redeem({ code: invite.code, displayName: "Dev", device });
  }, 60_000);

  // The data folder holds real toolchains (JDK, .NET SDK, …): tens of thousands of files, which
  // take a while to delete on Windows.
  afterAll(async () => {
    await daemon.close();
    delete process.env.SELFHOST_NODE_MIRROR;
    // Windows holds a stopped app's files for a moment: retry instead of failing on EPERM.
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }, 180_000);

  it("detects a folder and proposes a plan", async () => {
    const root = folder("site", { "index.html": "<h1>static site</h1>" });
    const result = await as(owner).projects.detect({ path: root });
    expect(result).toMatchObject({ suggestedName: "site", plan: { detector: "static" } });
    expect(await codeOf(as(owner).projects.detect({ path: path.join(tmp, "missing") }))).toBe(
      "BAD_REQUEST",
    );
  });

  it("creates, runs, redeploys and stops a Node app, with secrets kept out of logs", async () => {
    const root = folder("api", { "server.js": SERVER });
    const created = await as(owner).projects.create({
      name: "My API",
      path: root,
      plan: nodePlan(),
      env: [
        { key: "GREETING", value: "world", secret: false },
        { key: "API_TOKEN", value: "s3cr3t-value", secret: true },
      ],
    });
    expect(created).toMatchObject({ name: "My API", slug: "my-api" });

    const running = await waitFor(
      created.id,
      (p) => service(p).latestDeployment?.state === "running",
    );
    const svc = service(running);
    expect(svc).toMatchObject({ status: "running", kind: "web", driver: "native" });
    expect(await (await fetch(svc.url!)).text()).toBe("hello world");

    const logs = await as(owner).services.logs({ id: svc.id });
    const text = logs.lines.map((l) => l.text);
    expect(text).toContain("token is ••••••");
    expect(text.join("\n")).not.toContain("s3cr3t-value");
    expect(text.some((t) => t.startsWith("Running at http://127.0.0.1:"))).toBe(true);

    // Settings: a developer sees the secret exists but not its value.
    expect(await as(developer).services.env({ id: svc.id })).toEqual([
      { key: "API_TOKEN", value: null, secret: true },
      { key: "GREETING", value: "world", secret: false },
    ]);
    await as(owner).services.setEnv({
      id: svc.id,
      vars: [
        { key: "GREETING", value: "again", secret: false },
        { key: "API_TOKEN", value: null, secret: true }, // keep the stored secret
      ],
    });
    const kept = (await as(owner).services.env({ id: svc.id })).find((v) => v.key === "API_TOKEN");
    expect(kept?.value).toBe("s3cr3t-value");

    const second = await as(owner).services.deploy({ id: svc.id });
    expect(second.number).toBe(2);
    await waitFor(
      created.id,
      (p) =>
        service(p).latestDeployment?.number === 2 &&
        service(p).latestDeployment?.state === "running",
    );
    expect(await (await fetch(svc.url!)).text()).toBe("hello again");
    const history = await as(owner).services.deployments({ id: svc.id });
    expect(history.map((d) => [d.number, d.state])).toEqual([
      [2, "running"],
      [1, "superseded"],
    ]);

    // New log lines can be followed from the cursor.
    const after = await as(owner).services.logs({ id: svc.id, cursor: logs.cursor });
    expect(after.lines.some((l) => l.deploymentId === second.id)).toBe(true);

    const stopped = await as(owner).services.stop({ id: svc.id });
    expect(stopped.status).toBe("stopped");
    expect(stopped.latestDeployment?.state).toBe("stopped");
    await expect(fetch(svc.url!)).rejects.toThrow();
  }, 60_000);

  it("detects a Python app and names it from pyproject.toml", async () => {
    const root = folder("py-detect", {
      "pyproject.toml": '[project]\nname = "notes-api"\ndependencies = ["fastapi[standard]"]\n',
      "main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
    });
    const result = await as(owner).projects.detect({ path: root });
    expect(result).toMatchObject({
      suggestedName: "notes-api",
      plan: {
        detector: "python",
        runtime: { name: "python", source: "managed" },
        start: { command: "uvicorn", args: ["main:app", "--host", "${HOST}", "--port", "${PORT}"] },
      },
    });
  });

  // Downloads uv, a Python and a package for real, so only where the network is allowed (CI).
  it.runIf(process.env.SELFHOST_NETWORK_TESTS === "1")(
    "runs a Python app in its own .venv with a managed Python",
    async () => {
      const root = folder("py-app", {
        "requirements.txt": "six==1.16.0\n",
        "main.py": [
          "import sys, six",
          "from http.server import BaseHTTPRequestHandler, HTTPServer",
          "class Hello(BaseHTTPRequestHandler):",
          "    def do_GET(self):",
          "        body = ('hello from python %d.%d with six %s in %s' % (sys.version_info[0], sys.version_info[1], six.__version__, sys.prefix)).encode()",
          "        self.send_response(200); self.end_headers(); self.wfile.write(body)",
          "print('listening on', sys.argv[1], sys.argv[2])",
          "HTTPServer((sys.argv[1], int(sys.argv[2])), Hello).serve_forever()",
        ].join("\n"),
        ".python-version": "3.12\n",
      });
      const detected = await as(owner).projects.detect({ path: root });
      const plan: Plan = {
        ...detected.plan!,
        start: { command: "python", args: ["main.py", "${HOST}", "${PORT}"] },
      };
      expect(plan.install).toEqual([
        { command: "uv", args: ["venv", "--allow-existing", ".venv"] },
        { command: "uv", args: ["pip", "install", "-r", "requirements.txt"] },
      ]);
      const created = await as(owner).projects.create({
        name: "Py app",
        path: root,
        plan,
        env: [],
      });
      let last: Project | undefined;
      for (let i = 0; i < 900; i++) {
        last = await as(owner).projects.get({ id: created.id });
        const state = service(last).latestDeployment?.state;
        if (state === "running" || state === "failed") break;
        await new Promise((r) => setTimeout(r, 200));
      }
      const svc = service(last!);
      const logs = (await as(owner).services.logs({ id: svc.id })).lines.map((l) => l.text);
      expect(svc.latestDeployment?.state, logs.join("\n")).toBe("running");
      const body = await (await fetch(svc.url!)).text();
      expect(body).toMatch(/^hello from python 3\.12 with six 1\.16\.0 in /);
      // The app's own environment, not the system Python.
      expect(fs.realpathSync(body.split(" in ")[1]!)).toBe(
        fs.realpathSync(path.join(root, ".venv")),
      );
      expect(logs.some((t) => /^Using python 3\.12\.\d+ \(managed\)$/.test(t))).toBe(true);
      // Printed lines show up without waiting for a buffer to fill.
      expect(logs.some((t) => t.startsWith("listening on 127.0.0.1 "))).toBe(true);
      await as(owner).services.stop({ id: svc.id });
    },
    240_000,
  );

  it("detects a Go app and names it from go.mod", async () => {
    const root = folder("go-detect", {
      "go.mod": "module github.com/acme/orders/v2\n\ngo 1.24\n",
      "cmd/orders/main.go": 'package main\nimport "os"\nvar port = os.Getenv("PORT")\n',
      ".selfhost/bin/orders": "an earlier build",
    });
    const result = await as(owner).projects.detect({ path: root });
    expect(result).toMatchObject({
      suggestedName: "orders",
      plan: {
        detector: "go",
        runtime: { name: "go", version: "1.24", source: "managed" },
        build: [{ command: "go", args: ["build", "-o", ".selfhost/bin/", "./cmd/orders"] }],
        start: { command: "./.selfhost/bin/orders", args: [] },
      },
    });
  });

  // Downloads Go and a module for real, so only where the network is allowed (CI).
  it.runIf(process.env.SELFHOST_NETWORK_TESTS === "1")(
    "builds and runs a Go app with a managed Go",
    async () => {
      const root = folder("go-app", {
        "go.mod": "module example.com/hello\n\ngo 1.24\n\nrequire github.com/google/uuid v1.6.0\n",
        "go.sum": [
          "github.com/google/uuid v1.6.0 h1:NIvaJDMOsjHA8n1jAhLSgzrAzy1Hgr+hNrb57e+94F0=",
          "github.com/google/uuid v1.6.0/go.mod h1:TIyPZe4MgqvfeYDBFedMoGGpEw/LqOeaOT+nhxU+yHo=",
          "",
        ].join("\n"),
        "main.go": [
          "package main",
          "",
          "import (",
          '\t"fmt"',
          '\t"net/http"',
          '\t"os"',
          '\t"runtime"',
          "",
          '\t"github.com/google/uuid"',
          ")",
          "",
          "func main() {",
          '\tid := uuid.NewSHA1(uuid.NameSpaceURL, []byte("selfhost"))',
          '\thttp.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {',
          '\t\tfmt.Fprintf(w, "hello from %s, id %s", runtime.Version(), id)',
          "\t})",
          '\tfmt.Println("listening on", os.Getenv("PORT"))',
          '\tpanic(http.ListenAndServe("127.0.0.1:"+os.Getenv("PORT"), nil))',
          "}",
          "",
        ].join("\n"),
      });
      const detected = await as(owner).projects.detect({ path: root });
      expect(detected.plan?.start).toEqual({ command: "./.selfhost/bin/hello", args: [] });
      const created = await as(owner).projects.create({
        name: "Go app",
        path: root,
        plan: detected.plan!,
        env: [],
      });
      let last: Project | undefined;
      for (let i = 0; i < 900; i++) {
        last = await as(owner).projects.get({ id: created.id });
        const state = service(last).latestDeployment?.state;
        if (state === "running" || state === "failed") break;
        await new Promise((r) => setTimeout(r, 200));
      }
      const svc = service(last!);
      const logs = (await as(owner).services.logs({ id: svc.id })).lines.map((l) => l.text);
      expect(svc.latestDeployment?.state, logs.join("\n")).toBe("running");
      const body = await (await fetch(svc.url!)).text();
      // Built by the newest Go (1.24 is the app's minimum), with the module it downloaded.
      expect(body).toMatch(/^hello from go1\.(2[4-9]|[3-9]\d)\.\d+, id [0-9a-f-]{36}$/);
      expect(logs.some((t) => /^Using go 1\.\d+\.\d+ \(managed\)$/.test(t))).toBe(true);
      expect(logs).toContain(`listening on ${new URL(svc.url!).port}`);
      // Modules and the build cache live in the engine's data folder, not the user's.
      expect(
        fs.existsSync(
          path.join(daemon.config.dataDir, "cache", "go", "mod", "github.com", "google"),
        ),
      ).toBe(true);
      await as(owner).services.stop({ id: svc.id });
    },
    300_000,
  );

  it("detects a Spring Boot app built with Maven", async () => {
    const root = folder("java-detect", {
      "pom.xml":
        "<project><parent><artifactId>spring-boot-starter-parent</artifactId><version>3.4.1</version></parent><artifactId>orders</artifactId><version>1.0.0</version><properties><java.version>17</java.version></properties></project>",
    });
    const result = await as(owner).projects.detect({ path: root });
    expect(result).toMatchObject({
      suggestedName: "orders",
      plan: {
        detector: "java",
        runtime: { name: "java", version: "17", source: "managed" },
        packageManager: "maven@3.9.11",
        start: {
          command: "java",
          args: [
            "-jar",
            "target/orders-1.0.0.jar",
            "--server.port=${PORT}",
            "--server.address=${HOST}",
          ],
        },
      },
    });
  });

  /** Runs a project until it's running or failed, and returns its service and logs. */
  async function runToEnd(name: string, root: string, plan: Plan) {
    const created = await as(owner).projects.create({ name, path: root, plan, env: [] });
    let last: Project | undefined;
    for (let i = 0; i < 2400; i++) {
      last = await as(owner).projects.get({ id: created.id });
      const state = service(last).latestDeployment?.state;
      if (state === "running" || state === "failed") break;
      await new Promise((r) => setTimeout(r, 250));
    }
    const svc = service(last!);
    const logs = (await as(owner).services.logs({ id: svc.id })).lines.map((l) => l.text);
    return { svc, logs };
  }

  // Downloads a JDK, Maven, Gradle and plugins for real, so only where the network is allowed (CI).
  it.runIf(process.env.SELFHOST_NETWORK_TESTS === "1")(
    "builds and runs Java apps with a managed JDK, Maven and Gradle",
    async () => {
      const maven = folder("java-maven", {
        "pom.xml": [
          "<project>",
          "  <modelVersion>4.0.0</modelVersion>",
          "  <groupId>demo</groupId>",
          "  <artifactId>hello</artifactId>",
          "  <version>1.0</version>",
          "  <properties><maven.compiler.release>17</maven.compiler.release></properties>",
          "  <build><plugins><plugin>",
          "    <artifactId>maven-jar-plugin</artifactId>",
          "    <version>3.4.2</version>",
          "    <configuration><archive><manifest><mainClass>demo.Main</mainClass></manifest></archive></configuration>",
          "  </plugin></plugins></build>",
          "</project>",
          "",
        ].join("\n"),
        "src/main/java/demo/Main.java": JAVA_SERVER,
      });
      const mavenPlan = (await as(owner).projects.detect({ path: maven })).plan!;
      expect(mavenPlan.start).toEqual({ command: "java", args: ["-jar", "target/hello-1.0.jar"] });
      const m = await runToEnd("Maven app", maven, mavenPlan);
      expect(m.svc.latestDeployment?.state, m.logs.join("\n")).toBe("running");
      const mavenBody = await (await fetch(m.svc.url!)).text();
      expect(mavenBody).toMatch(/^hello from java 17 via /);
      // The managed JDK, and Maven's repository in the engine's data folder.
      expect(fs.realpathSync(mavenBody.split(" via ")[1]!)).toContain(
        fs.realpathSync(path.join(daemon.config.dataDir, "runtimes", "java")),
      );
      expect(
        fs.existsSync(path.join(daemon.config.dataDir, "cache", "maven", "repository", "org")),
      ).toBe(true);
      expect(m.logs.some((t) => /^Using java 17\.\S+ \(managed\)$/.test(t))).toBe(true);
      await as(owner).services.stop({ id: m.svc.id });

      const gradle = folder("java-gradle", {
        "settings.gradle": "rootProject.name = 'greeter'\n",
        "build.gradle": [
          "plugins { id 'application' }",
          "java { toolchain { languageVersion = JavaLanguageVersion.of(21) } }",
          "application { mainClass = 'demo.Main' }",
          "",
        ].join("\n"),
        "src/main/java/demo/Main.java": JAVA_SERVER,
      });
      const gradlePlan = (await as(owner).projects.detect({ path: gradle })).plan!;
      expect(gradlePlan.start).toEqual({
        command: "java",
        args: ["-cp", "build/install/greeter/lib/*", "demo.Main"],
      });
      const g = await runToEnd("Gradle app", gradle, gradlePlan);
      expect(g.svc.latestDeployment?.state, g.logs.join("\n")).toBe("running");
      expect(await (await fetch(g.svc.url!)).text()).toMatch(/^hello from java 21 via /);
      expect(
        fs.existsSync(path.join(daemon.config.dataDir, "cache", "gradle", "gradle.properties")),
      ).toBe(true);
      await as(owner).services.stop({ id: g.svc.id });
    },
    900_000,
  );

  // Downloads a .NET SDK and NuGet packages for real, so only where the network is allowed (CI).
  it.runIf(process.env.SELFHOST_NETWORK_TESTS === "1")(
    "publishes and runs an ASP.NET Core app with a managed .NET SDK",
    async () => {
      const root = folder("dotnet-api", {
        "HelloApi.csproj": [
          '<Project Sdk="Microsoft.NET.Sdk.Web">',
          "  <PropertyGroup>",
          "    <TargetFramework>net8.0</TargetFramework>",
          "    <ImplicitUsings>enable</ImplicitUsings>",
          "  </PropertyGroup>",
          '  <ItemGroup><PackageReference Include="Newtonsoft.Json" Version="13.0.3" /></ItemGroup>',
          "</Project>",
          "",
        ].join("\n"),
        "Program.cs": [
          "using System.Runtime.InteropServices;",
          "var app = WebApplication.CreateBuilder(args).Build();",
          'app.MapGet("/", () => $"hello from .NET {Environment.Version.Major} via {RuntimeEnvironment.GetRuntimeDirectory()}");',
          "app.Run();",
          "",
        ].join("\n"),
      });
      const plan = (await as(owner).projects.detect({ path: root })).plan!;
      expect(plan.runtime).toEqual({ name: "dotnet", version: "8.0", source: "managed" });
      expect(plan.start).toEqual({
        command: "dotnet",
        args: [".selfhost/publish/HelloApi.dll", "--urls", "http://${HOST}:${PORT}"],
      });
      const r = await runToEnd("ASP.NET app", root, plan);
      expect(r.svc.latestDeployment?.state, r.logs.join("\n")).toBe("running");
      const body = await (await fetch(r.svc.url!)).text();
      expect(body).toMatch(/^hello from \.NET 8 via /);
      // The managed SDK's runtime, and NuGet's packages in the engine's data folder.
      expect(fs.realpathSync(body.split(" via ")[1]!)).toContain(
        fs.realpathSync(path.join(daemon.config.dataDir, "runtimes", "dotnet")),
      );
      expect(
        fs.existsSync(
          path.join(daemon.config.dataDir, "cache", "nuget", "packages", "newtonsoft.json"),
        ),
      ).toBe(true);
      expect(
        r.logs.some((t) => /^Using dotnet 8\.0\.\S+ \(managed\)$/.test(t)),
        r.logs.join("\n"),
      ).toBe(true);
      await as(owner).services.stop({ id: r.svc.id });
    },
    900_000,
  );

  // Downloads Ruby and gems for real, so only where the network is allowed (CI).
  it.runIf(process.env.SELFHOST_NETWORK_TESTS === "1")(
    "installs gems and runs a Sinatra app on a managed Ruby",
    async () => {
      // Puma has a C extension, built with the computer's compiler; Windows has none by default,
      // so it gets WEBrick (plain Ruby).
      const native = process.platform !== "win32";
      const root = folder("sinatra-app", {
        Gemfile: [
          'source "https://rubygems.org"',
          'gem "sinatra", "4.1.1"',
          'gem "rackup", "2.2.1"',
          native ? 'gem "puma", "6.4.3"' : 'gem "webrick", "1.9.1"',
          "",
        ].join("\n"),
        ".ruby-version": "3.4\n",
        "app.rb": [
          'require "sinatra"',
          'get("/") { "hello from Ruby #{RUBY_VERSION} on #{request.env["SERVER_SOFTWARE"]} via #{RbConfig.ruby}" }',
          "",
        ].join("\n"),
      });
      const plan = (await as(owner).projects.detect({ path: root })).plan!;
      expect(plan.runtime).toEqual({ name: "ruby", version: "3.4", source: "managed" });
      expect(plan.start).toEqual({
        command: "bundle",
        args: ["exec", "ruby", "app.rb", "-o", "${HOST}", "-p", "${PORT}"],
      });
      const r = await runToEnd("Sinatra app", root, plan);
      expect(r.svc.latestDeployment?.state, r.logs.join("\n")).toBe("running");
      const body = await (await fetch(r.svc.url!)).text();
      expect(body).toMatch(
        native
          ? /^hello from Ruby 3\.4\.\d+ on puma 6\.4\.3/
          : /^hello from Ruby 3\.4\.\d+ on WEBrick/,
      );
      // The managed Ruby, and the gems in the app's own vendor/bundle.
      expect(fs.realpathSync(body.split(" via ")[1]!)).toContain(
        fs.realpathSync(path.join(daemon.config.dataDir, "runtimes", "ruby")),
      );
      const gems = path.join(root, "vendor", "bundle", "ruby", "3.4.0", "gems");
      expect(fs.readdirSync(gems)).toEqual(expect.arrayContaining(["sinatra-4.1.1"]));
      expect(
        r.logs.some((t) => /^Using ruby 3\.4\.\d+ \(managed\)$/.test(t)),
        r.logs.join("\n"),
      ).toBe(true);
      await as(owner).services.stop({ id: r.svc.id });
    },
    900_000,
  );

  // Downloads PHP, Composer and packages for real, so only where the network is allowed (CI).
  it.runIf(process.env.SELFHOST_NETWORK_TESTS === "1")(
    "installs packages with Composer and serves a Slim app on a managed PHP",
    async () => {
      const root = folder("slim-app", {
        "composer.json": JSON.stringify({
          name: "acme/hello-slim",
          require: { php: "^8.2", "slim/slim": "4.16.2", "slim/psr7": "1.8.2" },
          // The versions are pinned so the test is steady; Composer would otherwise refuse them
          // the day one gets a security advisory.
          config: { audit: { "block-insecure": false } },
        }),
        "public/index.php": [
          "<?php",
          "use Slim\\Factory\\AppFactory;",
          "require __DIR__ . '/../vendor/autoload.php';",
          "$app = AppFactory::create();",
          "$app->get('/', function ($request, $response) {",
          "    $response->getBody()->write('hello from slim on PHP ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . ' via ' . PHP_BINARY);",
          "    return $response;",
          "});",
          "$app->run();",
          "",
        ].join("\n"),
      });
      const detection = await as(owner).projects.detect({ path: root });
      const plan = detection.plan!;
      expect(detection.suggestedName).toBe("hello-slim");
      expect(plan.runtime).toEqual({ name: "php", version: "8.4", source: "managed" });
      expect(plan.start).toEqual({
        command: "php",
        args: ["-S", "${HOST}:${PORT}", "-t", "public"],
      });
      const r = await runToEnd("Slim app", root, plan);
      expect(r.svc.latestDeployment?.state, r.logs.join("\n")).toBe("running");
      const body = await (await fetch(r.svc.url!)).text();
      expect(body).toMatch(/^hello from slim on PHP 8\.4 via /);
      // The managed PHP, and the packages in the app's own vendor folder.
      expect(fs.realpathSync(body.split(" via ")[1]!)).toContain(
        fs.realpathSync(path.join(daemon.config.dataDir, "runtimes", "php")),
      );
      expect(fs.existsSync(path.join(root, "vendor", "slim", "slim", "Slim", "App.php"))).toBe(
        true,
      );
      expect(
        r.logs.some((t) => /^Using php 8\.4\.\d+ \(managed\)$/.test(t)),
        r.logs.join("\n"),
      ).toBe(true);
      await as(owner).services.stop({ id: r.svc.id });
    },
    900_000,
  );

  // Downloads rustup, a toolchain and a crate for real, so only where the network is allowed (CI).
  it.runIf(process.env.SELFHOST_NETWORK_TESTS === "1")(
    "builds a Rust program in release mode with a managed toolchain and runs it",
    async () => {
      const root = folder("rust-app", {
        "Cargo.toml": [
          "[package]",
          'name = "hello-rust"',
          'version = "0.1.0"',
          'edition = "2021"',
          "",
          "[dependencies]",
          'itoa = "=1.0.11"',
          "",
        ].join("\n"),
        "src/main.rs": [
          "use std::io::{Read, Write};",
          "use std::net::TcpListener;",
          "",
          "fn main() {",
          '    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());',
          '    let listener = TcpListener::bind(format!("127.0.0.1:{port}")).unwrap();',
          '    println!("listening on {port}");',
          "    for stream in listener.incoming() {",
          "        let mut stream = stream.unwrap();",
          "        let mut buf = [0u8; 1024];",
          "        let _ = stream.read(&mut buf);",
          "        let mut n = itoa::Buffer::new();",
          '        let body = format!("hello from rust, {} via {}", n.format(42), std::env::current_exe().unwrap().display());',
          '        let _ = write!(stream, "HTTP/1.1 200 OK\\r\\ncontent-length: {}\\r\\nconnection: close\\r\\n\\r\\n{}", body.len(), body);',
          "    }",
          "}",
          "",
        ].join("\n"),
      });
      const detection = await as(owner).projects.detect({ path: root });
      const plan = detection.plan!;
      expect(detection.suggestedName).toBe("hello-rust");
      expect(plan.runtime).toEqual({
        name: "rust",
        version: "stable",
        source: "managed",
        flexible: true,
      });
      expect(plan.start).toEqual({ command: "./.selfhost/target/release/hello-rust", args: [] });
      const r = await runToEnd("Rust program", root, plan);
      expect(r.svc.latestDeployment?.state, r.logs.join("\n")).toBe("running");
      const body = await (await fetch(r.svc.url!)).text();
      expect(body).toMatch(/^hello from rust, 42 via /);
      expect(fs.realpathSync(body.split(" via ")[1]!)).toBe(
        fs.realpathSync(
          path.join(
            root,
            ".selfhost",
            "target",
            "release",
            process.platform === "win32" ? "hello-rust.exe" : "hello-rust",
          ),
        ),
      );
      // The crate came through the managed cargo's registry, in the engine's data folder.
      const registry = path.join(
        daemon.config.dataDir,
        "runtimes",
        "rust",
        "cargo",
        "registry",
        "src",
      );
      expect(
        fs.readdirSync(registry).flatMap((d) => fs.readdirSync(path.join(registry, d))),
      ).toContain("itoa-1.0.11");
      expect(
        r.logs.some((t) => /^Using rust 1\.\d+\.\d+ \(managed\)$/.test(t)),
        r.logs.join("\n"),
      ).toBe(true);
      await as(owner).services.stop({ id: r.svc.id });
    },
    900_000,
  );

  it("serves a static site", async () => {
    const root = folder("static", { "index.html": "<h1>static site</h1>", ".env": "SECRET=1" });
    const detected = await as(owner).projects.detect({ path: root });
    const project = await as(owner).projects.create({
      name: "Static",
      path: root,
      plan: detected.plan!,
    });
    const running = await waitFor(
      project.id,
      (p) => service(p).latestDeployment?.state === "running",
    );
    expect(service(running).kind).toBe("static");
    expect(await (await fetch(service(running).url!)).text()).toBe("<h1>static site</h1>");
    expect(await (await fetch(`${service(running).url}/.env`)).text()).not.toContain("SECRET");
    await as(owner).projects.delete({ id: project.id });
    expect(await codeOf(as(owner).projects.get({ id: project.id }))).toBe("NOT_FOUND");
  }, 60_000);

  it("runs an app nothing recognised from commands written by hand: a TCP game server", async () => {
    // A "game server": no web page, a raw TCP port it's given as an argument, slow to start.
    const game = [
      'const net = require("node:net");',
      "const port = Number(process.argv[2]);",
      "setTimeout(() => {",
      "  net",
      "    .createServer((s) => {",
      // The readiness check hangs up at once: a reset on macOS and Windows, which must not
      // crash the server (it would, as an unhandled socket error).
      '      s.on("error", () => {});',
      '      s.end("welcome to the world\\n");',
      "    })",
      '    .listen(port, "127.0.0.1");',
      "}, 1500);",
    ].join("\n");
    const root = folder("game-server", { "game.js": game, "eula.txt": "eula=false\n" });
    expect((await as(owner).projects.detect({ path: root })).plan).toBeNull();

    const plan: Plan = {
      detector: "custom",
      confidence: 1,
      // No runtime: the commands use what's on this computer's PATH.
      install: [
        { command: "node", args: ["-e", "require('fs').writeFileSync('eula.txt', 'eula=true')"] },
      ],
      build: [],
      start: { command: "node", args: ["game.js", "${PORT}"] },
      workdir: ".",
      ports: [{ name: "main", protocol: "tcp" }],
      env: [],
      notes: [],
      startTimeoutSeconds: 120,
    };
    const project = await as(owner).projects.create({ name: "Game", path: root, plan });
    const running = await waitFor(
      project.id,
      (p) => service(p).latestDeployment?.state === "running",
    );
    expect(service(running).plan).toMatchObject({ detector: "custom", startTimeoutSeconds: 120 });
    expect(fs.readFileSync(path.join(root, "eula.txt"), "utf8")).toBe("eula=true");
    const greeting = await new Promise<string>((resolve, reject) => {
      const socket = net.connect(service(running).port!, "127.0.0.1");
      let text = "";
      socket.on("data", (d) => (text += String(d)));
      socket.on("end", () => resolve(text));
      socket.on("error", reject);
    });
    expect(greeting).toBe("welcome to the world\n");
    await as(owner).projects.delete({ id: project.id });
  }, 60_000);

  it("explains failed deployments in plain language", async () => {
    const root = folder("broken", { "server.js": SERVER });
    const missing = await as(owner).projects.create({
      name: "Missing settings",
      path: root,
      plan: nodePlan(),
    });
    const failed = await waitFor(
      missing.id,
      (p) => service(p).latestDeployment?.state === "failed",
    );
    expect(service(failed).latestDeployment?.error).toBe("Fill in the required setting: GREETING");

    const build = await as(owner).projects.create({
      name: "Bad build",
      path: root,
      plan: nodePlan({
        env: [],
        build: [
          { command: "node", args: ["-e", "console.error('compile error'); process.exit(2)"] },
        ],
      }),
    });
    const buildFailed = await waitFor(
      build.id,
      (p) => service(p).latestDeployment?.state === "failed",
    );
    expect(service(buildFailed).latestDeployment?.error).toMatch(/Exited with code 2/);
    const lines = (await as(owner).services.logs({ id: service(buildFailed).id })).lines;
    expect(lines.some((l) => l.stream === "stderr" && l.text === "compile error")).toBe(true);
  }, 60_000);

  it("needs the edit-commands permission to run commands detection didn't propose", async () => {
    const root = folder("dev-app", { "server.js": SERVER });
    expect(
      await codeOf(
        as(developer).projects.create({
          name: "Custom",
          path: root,
          plan: nodePlan(),
          deploy: false,
        }),
      ),
    ).toBe("FORBIDDEN");

    const site = folder("dev-site", { "index.html": "hi" });
    const detected = await as(developer).projects.detect({ path: site });
    expect(
      await codeOf(
        as(developer).projects.create({
          name: "Detected",
          path: site,
          plan: detected.plan!,
          deploy: false,
        }),
      ),
    ).toBe("OK");
  });

  it("keeps notes about an app, and clears them when emptied", async () => {
    const root = folder("noted", { "server.js": SERVER });
    const created = await as(owner).projects.create({
      name: "Noted",
      path: root,
      plan: nodePlan(),
      deploy: false,
    });
    expect(created.description).toBeNull();
    const noted = await as(owner).projects.update({
      id: created.id,
      description: "Admin login is in the team vault.\n",
    });
    expect(noted.description).toBe("Admin login is in the team vault.");
    expect((await as(owner).projects.get({ id: created.id })).description).toBe(
      "Admin login is in the team vault.",
    );
    const cleared = await as(owner).projects.update({ id: created.id, description: "  " });
    expect(cleared.description).toBeNull();
  });

  it("changes an app's commands and port, applied on its next start", async () => {
    const root = folder("editable", {
      "server.js": SERVER,
      "other.js": `require("http").createServer((q, r) => r.end("other " + process.env.PORT)).listen(process.env.PORT);`,
    });
    const created = await as(owner).projects.create({
      name: "Editable",
      path: root,
      plan: nodePlan(),
      env: [{ key: "GREETING", value: "x", secret: false }],
      deploy: false,
    });
    const svc = service(created);
    const plan = nodePlan({ start: { command: "node", args: ["other.js"] } });

    // A developer may change the port (PROJECT_EDIT) but not the commands (they're code).
    expect(await codeOf(as(developer).services.update({ id: svc.id, plan }))).toBe("FORBIDDEN");
    // Sending the same commands back isn't a change.
    expect(await codeOf(as(developer).services.update({ id: svc.id, plan: svc.plan! }))).toBe("OK");

    // Taken by another app, or by something else on this computer: say so, change nothing.
    const other = await as(owner).projects.create({
      name: "Neighbour",
      path: folder("neighbour", { "server.js": SERVER }),
      plan: nodePlan(),
      deploy: false,
    });
    const taken = service(other).port!;
    expect(await codeOf(as(owner).services.update({ id: svc.id, port: taken }))).toBe(
      "BAD_REQUEST",
    );
    const net = await import("node:net");
    const squatter = net.createServer().listen(0, "127.0.0.1");
    await new Promise((r) => squatter.once("listening", r));
    const busy = (squatter.address() as { port: number }).port;
    expect(await codeOf(as(owner).services.update({ id: svc.id, port: busy }))).toBe("BAD_REQUEST");
    squatter.close();

    // A free port and new commands: the next start uses both.
    const free = net.createServer().listen(0, "127.0.0.1");
    await new Promise((r) => free.once("listening", r));
    const port = (free.address() as { port: number }).port;
    await new Promise((r) => free.close(r));
    const updated = await as(owner).services.update({ id: svc.id, plan, port });
    expect(updated).toMatchObject({ port, url: `http://127.0.0.1:${port}` });
    expect(updated.plan?.start).toEqual({ command: "node", args: ["other.js"] });

    await as(owner).services.deploy({ id: svc.id });
    await waitFor(created.id, (p) => service(p).latestDeployment?.state === "running");
    expect(await (await fetch(`http://127.0.0.1:${port}`)).text()).toBe(`other ${port}`);
    await as(owner).services.stop({ id: svc.id });

    // Something else took the port while the app was stopped: the start fails and says so,
    // instead of that program answering for the app.
    const thief = net.createServer().listen(port, "127.0.0.1");
    await new Promise((r) => thief.once("listening", r));
    await as(owner).services.deploy({ id: svc.id });
    const blocked = await waitFor(
      created.id,
      (p) => service(p).latestDeployment?.state === "failed",
    );
    expect(service(blocked).latestDeployment?.error).toMatch(
      new RegExp(`Port ${port} is in use by another program`),
    );
    await new Promise((r) => thief.close(r));
  }, 60_000);

  it("keeps sidebar groups on the engine, the same for every member", async () => {
    const root = folder("grouped", { "index.html": "<h1>hi</h1>" });
    const detected = await as(owner).projects.detect({ path: root });
    const project = await as(owner).projects.create({
      name: "Grouped",
      path: root,
      plan: detected.plan!,
      deploy: false,
    });
    const roles = await as(owner).roles.list();
    const viewerInvite = await as(owner).invites.create({
      roleIds: [roles.find((r) => r.name === "Viewer")!.id],
      expiresInHours: 1,
    });
    const viewer = await daemon
      .client()
      .invites.redeem({ code: viewerInvite.code, displayName: "Vi", device });

    const stream = await as(viewer).events.stream();
    // Apps from earlier tests may still report their status: wait for the group's event.
    const groupEvent = (async () => {
      for (;;) {
        const { value, done } = await stream.next();
        if (done || (value as { type?: string }).type === "category.changed") return value;
      }
    })();
    await new Promise((r) => setTimeout(r, 200)); // let the subscription reach the daemon

    // A developer makes a group and puts the app in it; everyone sees it.
    const sites = await as(developer).categories.create({ name: "Sites", color: "indigo" });
    expect(await groupEvent).toMatchObject({
      type: "category.changed",
      categoryId: sites.id,
      change: "created",
    });
    await stream.return?.();
    const tools = await as(developer).categories.create({ name: "Tools", color: null });
    expect([sites.sortOrder, tools.sortOrder]).toEqual([0, 1]);
    await as(developer).projects.update({ id: project.id, categoryId: sites.id });
    expect((await as(viewer).categories.list()).map((c) => c.name)).toEqual(["Sites", "Tools"]);
    expect((await as(viewer).projects.get({ id: project.id })).categoryId).toBe(sites.id);

    // Viewers see groups but can't change them; unknown groups are refused.
    expect(await codeOf(as(viewer).categories.create({ name: "Mine", color: null }))).toBe(
      "FORBIDDEN",
    );
    expect(await codeOf(as(viewer).projects.update({ id: project.id, categoryId: tools.id }))).toBe(
      "FORBIDDEN",
    );
    expect(
      await codeOf(as(developer).projects.update({ id: project.id, categoryId: "nope" })),
    ).toBe("NOT_FOUND");

    // Rename and reorder, then delete: its apps become ungrouped.
    await as(developer).categories.update({ id: sites.id, name: "Websites", sortOrder: 2 });
    expect((await as(owner).categories.list()).map((c) => c.name)).toEqual(["Tools", "Websites"]);
    await as(developer).categories.delete({ id: sites.id });
    expect((await as(owner).categories.list()).map((c) => c.name)).toEqual(["Tools"]);
    expect((await as(owner).projects.get({ id: project.id })).categoryId).toBeNull();
    expect(await codeOf(as(developer).categories.delete({ id: sites.id }))).toBe("NOT_FOUND");
    await as(owner).projects.delete({ id: project.id });
  });
});
