// A full pass over the desktop app against a real engine that the app starts itself:
// set up, add and run an app, console, code, stop/start, every settings page, quit and reopen,
// the "Start the engine" button, and (when `docker` works here) running the app in Docker.
// node scripts/walkthroughs/full.mjs <repo> <shots dir>
// Set SKIP_DOCKER=1 to skip the Docker part, SKIP_PYTHON=1 / SKIP_GO=1 / SKIP_JAVA=1 / SKIP_DOTNET=1 / SKIP_GIT=1 / SKIP_RUBY=1 / SKIP_PHP=1 / SKIP_RUST=1 / SKIP_CUSTOM=1 / SKIP_HISTORY=1 / SKIP_BACKUPS=1 / SKIP_DOMAINS=1 / SKIP_DATABASES=1 / SKIP_MOTION=1 to skip those parts.
// Besides the screenshots it records GIFs of the flows (needs ImageMagick's `magick`).
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import net from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(process.argv[2] ?? ".");
const shots = path.resolve(process.argv[3] ?? path.join(os.tmpdir(), "selfhost-full-shots"));
fs.mkdirSync(shots, { recursive: true });
const require = createRequire(path.join(root, "apps/client/package.json"));
const electron = require("electron");
const { SupervisorClient } = await import(
  pathToFileURL(path.join(root, "plugins/drivers/native/dist/index.js")).href
);

const bs = String.fromCharCode(92);
const pipeFor = (n) =>
  process.platform === "win32"
    ? `${bs}${bs}.${bs}pipe${bs}${n}`
    : path.join(os.tmpdir(), `${n}.sock`);
const pipe = pipeFor(`selfhost-full-${process.pid}`);
const supPipe = pipeFor(`selfhost-full-${process.pid}-supervisor`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-full-"));
const dataDir = path.join(tmp, "daemon");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The shortcut key (CDP modifier bits): Cmd on macOS, Ctrl elsewhere, as the app expects. */
const MOD = process.platform === "darwin" ? 4 : 2;
// The engine's Git sees none of this computer's own Git settings (name, hooks, …).
const emptyGitConfig = path.join(tmp, "empty.gitconfig");
fs.writeFileSync(emptyGitConfig, "");
process.env.GIT_CONFIG_GLOBAL = emptyGitConfig;
process.env.GIT_CONFIG_NOSYSTEM = "1";
/** Git run by the walkthrough itself (the other side of a push). */
const gitHere = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8" });

// The sample app: a tiny HTTP server.
const appDir = path.join(tmp, "hello-app");
fs.mkdirSync(appDir);
fs.writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify({ name: "hello-app", version: "1.0.0", scripts: { start: "node server.js" } }),
);
fs.writeFileSync(
  path.join(appDir, "server.js"),
  `require("http").createServer((q, s) => s.end("hello from the full walkthrough")).listen(process.env.PORT, () => console.log("listening on " + process.env.PORT));`,
);
fs.writeFileSync(path.join(appDir, "notes.txt"), "first line\nsecond line\n");

// A FastAPI app: the engine gets uv, Python 3.12 and the packages itself (real downloads).
const pyDir = path.join(tmp, "py-api");
fs.mkdirSync(pyDir);
fs.writeFileSync(path.join(pyDir, "requirements.txt"), "fastapi==0.115.0\nuvicorn==0.30.6\n");
fs.writeFileSync(path.join(pyDir, ".python-version"), "3.12\n");
fs.writeFileSync(
  path.join(pyDir, "main.py"),
  [
    "import sys",
    "from fastapi import FastAPI",
    "",
    "app = FastAPI()",
    "",
    "@app.get('/')",
    "def hello():",
    "    return {'hello': 'python', 'version': '%d.%d' % sys.version_info[:2]}",
    "",
  ].join("\n"),
);

// A Go app using chi: the engine gets Go and the module itself (real downloads).
const goDir = path.join(tmp, "go-api");
fs.mkdirSync(goDir);
fs.writeFileSync(
  path.join(goDir, "go.mod"),
  "module example.com/go-api\n\ngo 1.24\n\nrequire github.com/go-chi/chi/v5 v5.2.1\n",
);
fs.writeFileSync(
  path.join(goDir, "go.sum"),
  [
    "github.com/go-chi/chi/v5 v5.2.1 h1:KOIHODQj58PmL80G2Eak4WdvUzjSJSm0vG72crDCqb8=",
    "github.com/go-chi/chi/v5 v5.2.1/go.mod h1:L2yAIGWB3H+phAw1NxKwWM+7eUH/lU8pOMm5hHcoops=",
    "",
  ].join("\n"),
);
fs.writeFileSync(
  path.join(goDir, "main.go"),
  [
    "package main",
    "",
    "import (",
    '\t"fmt"',
    '\t"net/http"',
    '\t"os"',
    '\t"runtime"',
    "",
    '\t"github.com/go-chi/chi/v5"',
    ")",
    "",
    "func main() {",
    "\tr := chi.NewRouter()",
    '\tr.Get("/", func(w http.ResponseWriter, _ *http.Request) {',
    '\t\tfmt.Fprintf(w, "hello from %s", runtime.Version())',
    "\t})",
    '\tport := os.Getenv("PORT")',
    '\tfmt.Println("listening on :" + port)',
    '\tpanic(http.ListenAndServe("127.0.0.1:"+port, r))',
    "}",
    "",
  ].join("\n"),
);

// A Spring Boot app built with Maven: the engine gets a JDK, Maven and the libraries itself.
const javaDir = path.join(tmp, "spring-api");
fs.mkdirSync(path.join(javaDir, "src", "main", "java", "demo"), { recursive: true });
fs.writeFileSync(
  path.join(javaDir, "pom.xml"),
  [
    "<project>",
    "  <modelVersion>4.0.0</modelVersion>",
    "  <parent>",
    "    <groupId>org.springframework.boot</groupId>",
    "    <artifactId>spring-boot-starter-parent</artifactId>",
    "    <version>3.4.1</version>",
    "  </parent>",
    "  <groupId>demo</groupId>",
    "  <artifactId>spring-api</artifactId>",
    "  <version>0.1.0</version>",
    "  <properties><java.version>21</java.version></properties>",
    "  <dependencies>",
    "    <dependency>",
    "      <groupId>org.springframework.boot</groupId>",
    "      <artifactId>spring-boot-starter-web</artifactId>",
    "    </dependency>",
    "  </dependencies>",
    "  <build><plugins><plugin>",
    "    <groupId>org.springframework.boot</groupId>",
    "    <artifactId>spring-boot-maven-plugin</artifactId>",
    "  </plugin></plugins></build>",
    "</project>",
    "",
  ].join("\n"),
);
fs.writeFileSync(
  path.join(javaDir, "src", "main", "java", "demo", "Application.java"),
  [
    "package demo;",
    "",
    "import org.springframework.boot.SpringApplication;",
    "import org.springframework.boot.autoconfigure.SpringBootApplication;",
    "import org.springframework.web.bind.annotation.GetMapping;",
    "import org.springframework.web.bind.annotation.RestController;",
    "",
    "@SpringBootApplication",
    "@RestController",
    "public class Application {",
    '  @GetMapping("/")',
    "  public String hello() {",
    '    return "hello from spring boot on java " + Runtime.version().feature();',
    "  }",
    "",
    "  public static void main(String[] args) {",
    "    SpringApplication.run(Application.class, args);",
    "  }",
    "}",
    "",
  ].join("\n"),
);

// An ASP.NET Core minimal API: the engine gets the .NET SDK and NuGet packages itself.
const dotnetDir = path.join(tmp, "orders-api");
fs.mkdirSync(dotnetDir, { recursive: true });
fs.writeFileSync(
  path.join(dotnetDir, "OrdersApi.csproj"),
  [
    '<Project Sdk="Microsoft.NET.Sdk.Web">',
    "  <PropertyGroup>",
    "    <TargetFramework>net10.0</TargetFramework>",
    "    <ImplicitUsings>enable</ImplicitUsings>",
    "    <Nullable>enable</Nullable>",
    "  </PropertyGroup>",
    "</Project>",
    "",
  ].join("\n"),
);
fs.writeFileSync(
  path.join(dotnetDir, "Program.cs"),
  [
    "var builder = WebApplication.CreateBuilder(args);",
    "var app = builder.Build();",
    "",
    "// A tiny orders API.",
    'app.MapGet("/", () => $"hello from asp.net core on .NET {Environment.Version.Major}");',
    "",
    "app.Run();",
    "",
  ].join("\n"),
);

// A Sinatra app on Puma (a gem with a C extension, built with this computer's compiler).
const rubyDir = path.join(tmp, "guestbook");
fs.mkdirSync(rubyDir, { recursive: true });
fs.writeFileSync(
  path.join(rubyDir, "Gemfile"),
  [
    'source "https://rubygems.org"',
    "",
    'gem "sinatra", "4.1.1"',
    'gem "rackup", "2.2.1"',
    'gem "puma", "6.4.3"',
    "",
  ].join("\n"),
);
fs.writeFileSync(
  path.join(rubyDir, "app.rb"),
  [
    'require "sinatra"',
    "",
    "# A tiny guestbook.",
    'get "/" do',
    '  "hello from sinatra on ruby #{RUBY_VERSION[0, 3]}"',
    "end",
    "",
  ].join("\n"),
);

// A Slim app, its packages installed with Composer.
const phpDir = path.join(tmp, "links-php");
fs.mkdirSync(path.join(phpDir, "public"), { recursive: true });
fs.writeFileSync(
  path.join(phpDir, "composer.json"),
  JSON.stringify(
    {
      name: "acme/links",
      require: { php: "^8.2", "slim/slim": "4.15.3", "slim/psr7": "1.8.0" },
      // Pinned versions: Composer would refuse them the day one gets a security advisory.
      config: { audit: { "block-insecure": false } },
    },
    null,
    2,
  ) + "\n",
);
fs.writeFileSync(
  path.join(phpDir, "public", "index.php"),
  [
    "<?php",
    "use Slim\\Factory\\AppFactory;",
    "",
    "require __DIR__ . '/../vendor/autoload.php';",
    "",
    "// A tiny link shortener.",
    "$app = AppFactory::create();",
    "$app->get('/', function ($request, $response) {",
    "    $response->getBody()->write('hello from slim on php ' . PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION);",
    "    return $response;",
    "});",
    "$app->run();",
    "",
  ].join("\n"),
);

// A "game server" nothing recognises: raw TCP on the port it's given as an argument, slow to
// start, and it needs its EULA accepted first. Set up by hand in Add app (ADR-0049).
const gameDir = path.join(tmp, "game-server");
fs.mkdirSync(gameDir, { recursive: true });
fs.writeFileSync(path.join(gameDir, "eula.txt"), "eula=false\n");
fs.writeFileSync(
  path.join(gameDir, "game.js"),
  [
    'const net = require("node:net");',
    "const port = Number(process.argv[2]);",
    'console.log("generating the world…");',
    "setTimeout(() => {",
    "  net",
    "    .createServer((s) => {",
    '      s.on("error", () => {});',
    '      s.end("welcome to the world\\n");',
    "    })",
    '    .listen(port, "127.0.0.1", () => console.log("game server ready on " + port));',
    "}, 1500);",
    "",
  ].join("\n"),
);

// A Rust program on the standard library and one small crate, built in release mode.
const rustDir = path.join(tmp, "status-rs");
fs.mkdirSync(path.join(rustDir, "src"), { recursive: true });
fs.writeFileSync(
  path.join(rustDir, "Cargo.toml"),
  [
    "[package]",
    'name = "status"',
    'version = "0.1.0"',
    'edition = "2021"',
    "",
    "[dependencies]",
    'itoa = "=1.0.11"',
    "",
  ].join("\n"),
);
fs.writeFileSync(
  path.join(rustDir, "src", "main.rs"),
  [
    "use std::io::{Read, Write};",
    "use std::net::TcpListener;",
    "",
    "// A tiny status page.",
    "fn main() {",
    '    let port = std::env::var("PORT").unwrap_or_else(|_| "8080".into());',
    '    let listener = TcpListener::bind(format!("127.0.0.1:{port}")).expect("port in use");',
    '    println!("status page listening on {port}");',
    "    let mut served = 0u64;",
    "    for stream in listener.incoming() {",
    "        let Ok(mut stream) = stream else { continue };",
    "        let _ = stream.read(&mut [0u8; 1024]);",
    "        served += 1;",
    "        let mut n = itoa::Buffer::new();",
    '        let body = format!("hello from rust, request {}", n.format(served));',
    '        let _ = write!(stream, "HTTP/1.1 200 OK\\r\\ncontent-length: {}\\r\\nconnection: close\\r\\n\\r\\n{}", body.len(), body);',
    "    }",
    "}",
    "",
  ].join("\n"),
);

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${ok ? "" : detail}`.trimEnd());
  // A launch that failed: what the app and its install printed says why (the page doesn't).
  if (!ok && / launched\b/.test(name)) console.log(recentAppLogs());
};

/** The end of the app logs the engine wrote in the last few minutes. */
function recentAppLogs(sinceMs = 15 * 60_000, lines = 40) {
  const logs = path.join(dataDir, "logs");
  const found = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (Date.now() - fs.statSync(full).mtimeMs < sinceMs) found.push(full);
    }
  };
  walk(logs);
  if (found.length === 0) return `(no app logs in ${logs} from the last few minutes)`;
  return found
    .map((file) => {
      const text = fs
        .readFileSync(file, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          try {
            const entry = JSON.parse(line);
            return `${entry.stream}: ${entry.text}`;
          } catch {
            return line;
          }
        });
      return `--- ${path.relative(logs, file)} (last ${lines} lines) ---\n${text.slice(-lines).join("\n")}`;
    })
    .join("\n");
}
const step = (title, s) => console.log(`\n=== ${title} ===\n${String(s).trim().slice(0, 700)}`);

/** The engine this run's app started: its pid is in the data folder's lock file. */
const enginePid = () => {
  try {
    return Number(fs.readFileSync(path.join(dataDir, "daemon.lock"), "utf8").trim()) || undefined;
  } catch {
    return undefined;
  }
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------------------------------------
// One app window, driven over the DevTools protocol.

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function openApp(name, extraEnv = {}) {
  const port = await freePort();
  const log = { text: "" };
  const child = spawn(
    electron,
    [".", `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(tmp, "client")}`],
    {
      cwd: path.join(root, "apps/client"),
      env: {
        ...process.env,
        // The engine the app starts gets these: never this user's real data, pipe or supervisor.
        SELFHOST_LOCAL_PIPE: pipe,
        SELFHOST_DATA_DIR: dataDir,
        // The first-run guide's examples go here, not into the real home folder.
        SELFHOST_EXAMPLES_HOME: tmp,
        SELFHOST_SUPERVISOR_PIPE: supPipe,
        SELFHOST_NODE_MIRROR: "http://127.0.0.1:9",
        ELECTRON_ENABLE_LOGGING: "1",
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  child.stdout.on("data", (d) => (log.text += d));
  child.stderr.on("data", (d) => (log.text += d));
  let quitting = false;
  child.once("exit", (code, signal) => {
    if (!quitting)
      console.log(`app ${name} exited on its own (${code ?? signal}):\n${log.text.slice(-4000)}`);
  });

  let target;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(300);
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(
        (t) => t.type === "page",
      );
    } catch {
      // not ready yet
    }
  }
  if (!target) throw new Error(`app ${name} didn't open:\n${log.text}`);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    pending.get(m.id)?.(m);
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const n = ++id;
      pending.set(n, resolve);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async (expression) => {
    const m = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return m.result?.result?.value ?? m.result?.exceptionDetails?.text;
  };
  const text = () => evaluate("document.body.innerText");
  const main = () => evaluate(`document.querySelector("main")?.innerText ?? ""`);
  // The newest dialog with something in it: one that just closed can linger, empty, while its
  // exit animation waits for a frame (a window behind others gets none).
  const dialog = () =>
    evaluate(
      `[...document.querySelectorAll("[role=dialog]")].map((d) => d.innerText).filter((t) => t.trim()).at(-1) ?? ""`,
    );
  const waitFor = async (needle, ms = 15000, read = text) => {
    let s = "";
    for (let t = 0; t < ms; t += 250) {
      s = (await read()) ?? "";
      if (typeof needle === "string" ? s.includes(needle) : needle.test(s)) return s;
      await sleep(250);
    }
    return `TIMEOUT waiting for "${needle}":\n${s}`;
  };
  const click = (label, sel = "button, a") =>
    evaluate(
      `(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})); if (!el) return "NO " + ${JSON.stringify(label)}; el.click(); return "ok"; })()`,
    );
  const fillLabel = (labelText, value) =>
    evaluate(
      `(() => { const l = [...document.querySelectorAll("label")].find((l) => l.textContent.includes(${JSON.stringify(labelText)})); if (!l) return "NO label"; const i = l.querySelector("input") ?? document.getElementById(l.htmlFor); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event("input", { bubbles: true })); return "ok"; })()`,
    );
  const focus = (selector) =>
    evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return "NO " + ${JSON.stringify(selector)}; el.focus(); return "ok"; })()`,
    );
  /** Real key presses (React and the editor only trust these). */
  const key = async (k, code = k, keyCode = 0, modifiers = 0) => {
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: k,
      code,
      windowsVirtualKeyCode: keyCode,
      modifiers,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: k,
      code,
      windowsVirtualKeyCode: keyCode,
      modifiers,
    });
  };
  const typeText = (t) => send("Input.insertText", { text: t });
  /** Close the open dialog with its own Close button. */
  const closeDialog = async () => {
    await evaluate(
      `[...document.querySelectorAll("[role=dialog] button")].find((b) => b.textContent.trim() === "Close" || b.getAttribute("aria-label") === "Close")?.click()`,
    );
    // A window behind others may get no frames, so the closing animation never ends and the
    // empty popup stays, catching clicks: finish it, as a visible window would.
    for (let i = 0; i < 20 && (await evaluate(`!!document.querySelector("[role=dialog]")`)); i++) {
      // Still open after a while (the click landed while a toast held focus): press Escape, as
      // a person would, rather than run every next step inside the stale dialog.
      if (i === 6) await key("Escape", "Escape", 27);
      await evaluate(
        `document.getAnimations().forEach((a) => { if (a.effect?.getTiming().iterations !== Infinity) a.finish(); })`,
      );
      await sleep(150);
    }
  };
  const shot = async (file) => {
    // A window behind others may get no frames, so CSS transitions freeze halfway (a tab's
    // underline on two tabs). Show where they end; endless ones (spinners) keep going.
    await evaluate(
      `document.getAnimations().forEach((a) => { if (a.effect?.getTiming().iterations !== Infinity) a.finish(); })`,
    );
    const m = await send("Page.captureScreenshot", { format: "png" });
    if (m.result?.data) fs.writeFileSync(path.join(shots, file + ".png"), m.result.data, "base64");
  };
  /**
   * Record the window until the returned stop() is called, then write <file>.gif (ImageMagick's
   * `magick`). A screenshot is taken about 8 times a second (the DevTools screencast goes quiet
   * while the page idles, and would miss the end); repeats only lengthen the frame before. Without
   * `magick` the frames are kept as JPEGs next to the screenshots.
   */
  const record = async (file) => {
    const frames = [];
    let recording = true;
    const loop = (async () => {
      while (recording) {
        const at = Date.now() / 1000;
        const m = await send("Page.captureScreenshot", { format: "jpeg", quality: 85 });
        const data = m.result?.data;
        if (data && data !== frames.at(-1)?.data) frames.push({ data, at });
        await sleep(Math.max(0, 125 - (Date.now() / 1000 - at) * 1000));
      }
    })();
    return async () => {
      await sleep(1200); // the last state stays on screen for a moment
      recording = false;
      await loop;
      const end = Date.now() / 1000;
      if (frames.length === 0) return;
      const dir = path.join(shots, `${file}-frames`);
      fs.mkdirSync(dir, { recursive: true });
      const args = [];
      frames.forEach((f, i) => {
        const name = path.join(dir, `${String(i).padStart(4, "0")}.jpg`);
        fs.writeFileSync(name, f.data, "base64");
        const next = frames[i + 1]?.at ?? end;
        // GIF delays are in hundredths of a second; browsers show < 2 as 10. Long waits are
        // cut to 3 s.
        args.push(
          "-delay",
          String(Math.min(300, Math.max(2, Math.round((next - f.at) * 100)))),
          name,
        );
      });
      const out = path.join(shots, `${file}.gif`);
      const r = spawnSync(
        "magick",
        [...args, "-loop", "0", "-resize", "960x>", "-layers", "Optimize", out],
        { stdio: "ignore" },
      );
      if (r.status === 0) fs.rmSync(dir, { recursive: true, force: true });
      else console.log(`no magick here: frames for ${file} are in ${dir}`);
    };
  };
  const errors = () =>
    log.text
      .split("\n")
      .filter((l) => /CONSOLE/.test(l) && /error|fail|refused|violat/i.test(l))
      .map((l) => l.slice(0, 300));
  const quit = async () => {
    quitting = true;
    ws.close();
    if (child.exitCode !== null) return;
    const exited = new Promise((r) => child.once("exit", r));
    if (process.platform === "win32") {
      // kill() ends the process at once on Windows, before Chromium writes localStorage to
      // disk. taskkill without /F closes the window instead, and the app quits with it.
      spawnSync("taskkill", ["/PID", String(child.pid)], { stdio: "ignore" });
    } else {
      child.kill(); // SIGTERM: Electron quits cleanly
    }
    await Promise.race([exited, sleep(8000)]);
    if (child.exitCode === null) child.kill("SIGKILL");
  };
  await send("Page.enable");
  // Public screenshots and recordings never show who ran them: the Windows user folder, the OS
  // account name (Spring Boot logs "started by <user>") and the computer's name become
  // placeholders as text renders (text only, not what's typed into inputs).
  const host = os.hostname();
  const names = [
    [host, "this-computer"],
    [host.split(".")[0], "this-computer"],
    [os.userInfo().username, "you"],
  ].filter(([name]) => name && name.length >= 3);
  const redact = `(() => {
    const names = ${JSON.stringify(names)};
    const fix = (n) => {
      let v = n.nodeValue.replace(/([A-Za-z]:[\\\\/]Users[\\\\/])[^\\\\/\\s]+/g, "$1you");
      for (const [name, as] of names) v = v.split(name).join(as);
      if (v !== n.nodeValue) n.nodeValue = v;
    };
    const all = (root) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) fix(n); };
    const go = () => {
      all(document.body);
      new MutationObserver((ms) => { for (const m of ms) { if (m.type === "characterData") fix(m.target); else for (const n of m.addedNodes) n.nodeType === 3 ? fix(n) : all(n); } }).observe(document.body, { subtree: true, childList: true, characterData: true });
    };
    document.body ? go() : addEventListener("DOMContentLoaded", go);
  })()`;
  await send("Page.addScriptToEvaluateOnNewDocument", { source: redact });
  await evaluate(redact);
  return {
    child,
    log,
    evaluate,
    text,
    main,
    dialog,
    waitFor,
    click,
    fillLabel,
    focus,
    key,
    typeText,
    closeDialog,
    shot,
    record,
    send,
    errors,
    quit,
  };
}

const ok = (s) => !String(s).startsWith("TIMEOUT");
const httpGet = async (url) => {
  try {
    return await (await fetch(url)).text();
  } catch (e) {
    return `ERROR ${e.message}${e.cause ? ` (${e.cause.code ?? e.cause.message})` : ""}`;
  }
};
const appPort = (s) => Number(/127\.0\.0\.1:(\d+)|localhost:(\d+)/.exec(s)?.slice(1).find(Boolean));

let app;
let dockerUsed = false;
const ourContainers = () =>
  spawnSync("docker", ["ps", "-aq", "--no-trunc", "--filter", "label=selfhost.service"], {
    encoding: "utf8",
  })
    .stdout?.split("\n")
    .filter(Boolean) ?? [];
let containersBefore = [];
try {
  // 1. First launch: the app starts the engine by itself.
  app = await openApp("first");
  await app.evaluate(`window.resizeTo?.(1360, 860)`);
  const welcome = await app.waitFor("Become the owner", 45000);
  check("app started the engine on first launch", ok(welcome), welcome);
  check(
    "engine is a separate, detached process",
    Boolean(enginePid()) && enginePid() !== app.child.pid,
  );
  if (process.platform === "linux") {
    // The engine outlives the app: it must not hold any of Electron's files or sockets.
    const held = fs
      .readdirSync(`/proc/${enginePid()}/fd`)
      .map((fd) => {
        try {
          return fs.readlinkSync(`/proc/${enginePid()}/fd/${fd}`);
        } catch {
          return "";
        }
      })
      .filter((l) => !l.endsWith("engine.log")) // its own stdout and stderr
      .filter((l) => /electron|\.pak$|\/dev\/dri|client[\\/]/.test(l));
    check("engine holds none of Electron's descriptors", held.length === 0, held.join(", "));
  }
  await app.shot("01-welcome");

  // 2. Become the owner.
  await app.fillLabel("Your name", "Ada");
  await app.click("Become the owner", "button[type=submit]");
  const home = await app.waitFor("Run your first app", 20000);
  check("owner set up, home page shown", ok(home), home);
  await app.shot("02-home");

  // 2b. The first-run guide: host an example (the real examples repo), see it live, learn the tabs.
  const guide = await app.waitFor("Let's host your first app", 20000);
  check("the first-run guide opens for the new owner", ok(guide), guide.slice(0, 200));
  const stopGuide = await app.record("02b-first-run-guide");
  await app.click("Let's go", "[role=dialog] button");
  await app.waitFor("Pick an app to host", 10000);
  await app.click("A web page", "[role=dialog] [role=radio]");
  await app.shot("02b-guide-pick");
  await app.click("Host it", "[role=dialog] button");
  const seeIt = await app.waitFor(/See it/, 180000, () =>
    app.evaluate(
      `[...document.querySelectorAll("[role=dialog] button")].filter((b) => !b.disabled).map((b) => b.textContent).join("|")`,
    ),
  );
  check("the example is cloned and starts", ok(seeIt), seeIt);
  await app.click("See it", "[role=dialog] button");
  const live = await app.waitFor("It's live", 10000);
  check("the guide shows the app live", ok(live), live.slice(0, 200));
  const exampleUrl = await app.evaluate(
    `document.querySelector("[role=dialog] a[href^='http']")?.href ?? ""`,
  );
  let exampleBody = exampleUrl ? await httpGet(exampleUrl) : "no link";
  // Says how long after "It's live" it answered, if not at once: a person may click right away.
  for (let i = 1; i <= 30 && exampleUrl && !exampleBody.includes("It works"); i++) {
    console.log(`example not answering yet (try ${i}): ${exampleBody.slice(0, 200)}`);
    await sleep(500);
    exampleBody = await httpGet(exampleUrl);
  }
  check(
    "the example answers at its address",
    exampleBody.includes("It works"),
    exampleBody.slice(0, 200),
  );
  await app.shot("02b-guide-live");
  await app.click("Next", "[role=dialog] button");
  await app.waitFor("Your way around", 10000);
  await app.click("Take me to my app", "[role=dialog] button");
  // It goes to the example's page, then closes.
  await app.waitFor(/\/p\//, 15000, () => app.evaluate("location.pathname"));
  const done = await app.waitFor("A web page", 15000, app.main);
  // Then the guide closes.
  await app.waitFor("closed", 10000, async () =>
    (await app.text()).includes("Your way around") ? "" : "closed",
  );
  check(
    "the guide ends on the example's page",
    ok(done) && !(await app.text()).includes("Your way around"),
    done.slice(0, 200),
  );
  await sleep(1200);
  await stopGuide();

  // 2c. With the guide done, a card says once that there's a phone app; an answer puts it away.
  const notice = await app.waitFor("Now on your phone", 10000);
  check("the phone app is announced after the guide", ok(notice), notice.slice(0, 200));
  await app.shot("02c-phone-app-notice");
  await app.click("Not now");
  check(
    "the announcement stays away once answered",
    ok(
      await app.waitFor("answered", 5000, async () =>
        (await app.text()).includes("Now on your phone") ||
        (await app.evaluate(`localStorage.getItem("selfhost:phone-app-seen")`)) !== "true"
          ? ""
          : "answered",
      ),
    ),
  );

  // 3. Add the sample app and launch it (recorded as 03-add-app.gif).
  const stopRecording = await app.record("03-add-app");
  step("new app", await app.click("New app"));
  await app.waitFor("Where's your app?");
  await sleep(600);
  await app.fillLabel("path", appDir);
  await sleep(600);
  await app.click("Look", "button[type=submit]");
  const detected = await app.waitFor("Looks right", 20000);
  check("Node app detected", ok(detected) && /Node/i.test(detected), detected);
  await app.shot("03-detected");
  await sleep(1500);
  await app.click("Looks right");
  await app.waitFor("Make it yours");
  await sleep(800);
  await app.click("", "[aria-label=Sky]");
  await sleep(800);
  await app.click("Launch", "button[type=submit]");
  const launched = await app.waitFor("It keeps running", 120000);
  check("app launched", ok(launched), launched);
  await app.click("Open app");
  const overview = await app.waitFor("Up for", 30000, app.main);
  check("overview shows it running", ok(overview), overview);
  await sleep(4000); // a few stats samples
  await stopRecording();
  const ov = await app.main();
  step("overview", ov);
  await app.shot("04-overview");
  const port = appPort(ov) || appPort(await app.text());
  const body = port ? await httpGet(`http://127.0.0.1:${port}/`) : "no port shown";
  check("app answers over HTTP", body.includes("hello from the full walkthrough"), body);
  check("live CPU/memory shown", /MB|KB|GB/.test(ov) && /%/.test(ov), ov);

  // Recorded history (ADR-0050): the running app is sampled in the background, so a past
  // range has its average and peak within a minute or two.
  if (!process.env.SKIP_HISTORY) {
    await app.click("24 hours", "[aria-label='Time range'] button, [role=radio]");
    const recorded = await app.waitFor(/Average [\d.]+%? · Peak/, 150000, () =>
      app.evaluate(`document.querySelector("section[aria-label=CPU]")?.textContent ?? ""`),
    );
    check("24 hours shows the recorded average and peak", ok(recorded), recorded);
    await app.shot("04c-overview-24h");
    await app.click("7 days", "[aria-label='Time range'] button, [role=radio]");
    const week = await app.waitFor(/Average .* · Peak/, 15000, () =>
      app.evaluate(`document.querySelector("section[aria-label=Memory]")?.textContent ?? ""`),
    );
    check("7 days counts the hour under way", ok(week) && /B/.test(week), week);
    await app.click("Live", "[aria-label='Time range'] button, [role=radio]");
  }

  // 4. Console: app output, then a command.
  await app.click("Console", "nav a");
  const output = await app.waitFor("listening on", 20000, app.main);
  check("console shows app output", ok(output), output);
  await app.click("Commands", "[aria-label='Console view'] button, [role=radio], button");
  await sleep(500);
  console.log("focus console:", await app.focus("input[aria-label='Run a command']"));
  // The console's shell is cmd.exe on Windows and sh elsewhere: node -e reads the same in both,
  // and the answer (42) isn't in the command, so it only shows up when the command really ran.
  await app.typeText(`node -e "console.log('console-works-' + 6 * 7)"`);
  await app.key("Enter", "Enter", 13);
  // textContent: the log rows aren't all in innerText (they render lazily).
  const consoleLog = () => app.evaluate(`document.querySelector("main")?.textContent ?? ""`);
  const cmd = await app.waitFor("console-works-42", 15000, consoleLog);
  check("console runs a command in a shell", ok(cmd), cmd);
  await app.shot("05-console");

  // 5. Code: the file tree and the editor.
  await app.click("Code", "nav a");
  // A window nobody can see (an idle or locked screen) gets no frames, and a tab switch waits for
  // one to show; screenshots make frames, as a visible window would.
  const code = await app.waitFor("server.js", 15000, async () => {
    await app.shot("frame");
    return app.main();
  });
  check("code tab lists the app files", ok(code) && code.includes("notes.txt"), code);
  await app.click("notes.txt", "[role=treeitem]");
  const editor = await app.waitFor(/second line/, 15000, () =>
    app.evaluate(`document.querySelector(".cm-content")?.textContent ?? ""`),
  );
  check("editor opens a file", ok(editor), editor);
  await app.shot("06-code");

  // Search in files (Ctrl+Shift+F, Cmd on macOS): results by file, a result opens the file at the match.
  await app.key("F", "KeyF", 70, MOD | 8 /* Shift */);
  await sleep(400);
  const searchFocused = await app.evaluate(
    `document.activeElement?.getAttribute("aria-label") ?? ""`,
  );
  check("Ctrl+Shift+F opens search in files", searchFocused === "Search in files", searchFocused);
  await app.typeText("listening");
  const results = await app.waitFor(/1 result in 1 file/, 20000, app.main);
  check(
    "search finds the line in server.js",
    ok(results) &&
      (await app.evaluate(`document.querySelectorAll("aside mark").length`)) === 1 &&
      results.includes("server.js"),
    results,
  );
  await app.shot("06-code-search");
  await app.click("", "aside button[aria-label^='server.js line']");
  const selected = await app.waitFor("listening", 10000, () =>
    app.evaluate(`(() => { const s = getSelection(); return s ? String(s) : ""; })()`),
  );
  check("a result opens the file with the match selected", ok(selected), selected);
  await app.click("Files", "aside button");

  // 5b. A domain with HTTPS (ADR-0025): ports above 1024 (no privileges needed), then
  // hello.localhost, which Caddy certifies with its own CA; the app answers through it.
  if (!process.env.SKIP_DOMAINS) {
    const httpsPort = 18443 + (process.pid % 500);
    await app.click("Settings", "aside button");
    await app.waitFor("Color scheme");
    await app.click("Domains", "nav[aria-label='Settings sections'] button");
    await app.waitFor("HTTPS port", 10000, app.dialog);
    await app.fillLabel("HTTP port", String(httpsPort + 1));
    await app.fillLabel("HTTPS port", String(httpsPort));
    await app.click("Save", "[role=dialog] button[type=submit]");
    await sleep(800);
    await app.closeDialog();
    await app.click("Tunnel", "nav a");
    await app.waitFor("Domains", 15000, app.main);
    await app.evaluate(
      `(() => { const i = document.querySelector('main input[aria-label="Domain"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "hello.localhost"); i.dispatchEvent(new Event("input", { bubbles: true })); })()`,
    );
    await sleep(300);
    await app.click("Add domain", "main button");
    const domainShown = await app.waitFor("hello.localhost", 15000, app.main);
    check("a domain is added to the app", ok(domainShown), domainShown);
    let through = "";
    for (let i = 0; i < 120 && !through.includes("hello from the full walkthrough"); i++) {
      through = await new Promise((resolve) => {
        const req = https.get(
          {
            host: "127.0.0.1",
            port: httpsPort,
            servername: "hello.localhost",
            headers: { host: "hello.localhost" },
            rejectUnauthorized: false,
          },
          (res) => {
            let text = "";
            res.on("data", (d) => (text += String(d)));
            res.on("end", () => resolve(text));
          },
        );
        req.on("error", (e) => resolve(`error: ${e.message}`));
      });
      if (!through.includes("hello from the full walkthrough")) await sleep(1000);
    }
    check(
      "the app answers at its domain over HTTPS",
      through.includes("hello from the full walkthrough"),
      through,
    );
    await sleep(1500);
    await app.shot("05d-domains");
    await app.evaluate(
      `document.querySelector('main button[aria-label="Remove hello.localhost"]')?.click()`,
    );
    await sleep(1000);
  }

  // 6. Stop, then start again.
  await app.click("Overview", "nav a");
  await sleep(500);
  await app.click("Stop", "header button, main button");
  const stopped = await app.waitFor(/Stopped/, 30000, app.text);
  const crashed = /Exited with code|Crashed/i.test(await app.text());
  check("stop shows Stopped (not a crash)", ok(stopped) && !crashed, await app.main());
  check("app no longer answers", (await httpGet(`http://127.0.0.1:${port}/`)).startsWith("ERROR"));
  await app.shot("07-stopped");
  await app.click("Start", "header button, main button");
  const restarted = await app.waitFor("Up for", 60000, app.main);
  check("start brings it back", ok(restarted), restarted);

  // 6b. Sidebar groups live on the engine, shared by every device.
  const [connId, projId] = await app.evaluate(
    `(() => { const m = /\\/w\\/([^/]+)\\/p\\/([^/?#]+)/.exec(location.href); return m ? [m[1], m[2]] : ["", ""]; })()`,
  );
  const appName = await app.evaluate(
    `document.querySelector(${JSON.stringify(`aside a[href*="${projId}"]`)})?.textContent.trim() ?? ""`,
  );
  const groupText = (name) =>
    app.evaluate(
      `[...document.querySelectorAll("aside [data-group]")].map((g) => g.innerText).find((t) => t.includes(${JSON.stringify(name)})) ?? ""`,
    );
  const waitGroup = async (name, present = true) => {
    for (let i = 0; i < 60; i++) {
      const t = await groupText(name);
      if (present ? t.includes(appName) : !t) return true;
      await sleep(250);
    }
    return false;
  };
  const rightClick = (selector) =>
    app.evaluate(
      `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return "NO " + ${JSON.stringify(selector)}; const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: r.x + 5, clientY: r.y + 5 })); return "ok"; })()`,
    );
  // A new group from the + menu, and the app moved into it from its own menu.
  console.log(
    "add menu:",
    await app.evaluate(
      `(() => { const t = document.querySelector("aside [aria-label=Add]"); if (!t) return "NO ADD"; for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); return "ok"; })()`,
    ),
  );
  await sleep(300);
  console.log("new group:", await app.click("New group", "[role=menuitem]"));
  step(
    "group dialog",
    await app.waitFor("Everyone in this workspace sees the same groups", 5000, app.dialog),
  );
  console.log("name:", await app.fillLabel("Name", "Websites"));
  await sleep(200);
  console.log("create:", await app.click("Create group", "[role=dialog] button[type=submit]"));
  for (
    let i = 0;
    i < 40 && !(await app.evaluate(`!!document.querySelector("aside [data-group]")`));
    i++
  )
    await sleep(250);
  console.log("app menu:", await rightClick(`aside a[href*="${projId}"]`));
  await sleep(300);
  console.log("move:", await app.click("Move to Websites", "[role=menuitem]"));
  check("an app moves into a new group", await waitGroup("Websites"));
  await sleep(300);
  await app.shot("06b-groups");
  console.log("group menu:", await rightClick("aside [data-group] button"));
  await sleep(300);
  console.log("remove:", await app.click("Remove group", "[role=menuitem]"));
  check(
    "removing a group ungroups its app",
    (await waitGroup("Websites", false)) &&
      (await app.evaluate(
        `!!document.querySelector(${JSON.stringify(`aside a[href*="${projId}"]`)})`,
      )),
  );

  // 6c. A Python app: detected as FastAPI, run in its own .venv with a managed Python.
  if (!process.env.SKIP_PYTHON) {
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await app.fillLabel("path", pyDir);
    await app.click("Look", "button[type=submit]");
    const pyDetected = await app.waitFor("Looks right", 20000);
    check(
      "Python app detected as FastAPI on Python 3.12",
      ok(pyDetected) && pyDetected.includes("FastAPI") && pyDetected.includes("Python 3.12"),
      pyDetected,
    );
    await app.shot("06c-python-detected");
    await app.click("Looks right");
    await app.waitFor("Make it yours");
    await app.click("Launch", "button[type=submit]");
    const pyLaunched = await app.waitFor("It keeps running", 300000);
    check("Python app launched (uv, Python and packages downloaded)", ok(pyLaunched), pyLaunched);
    await app.click("Open app");
    const pyOverview = await app.waitFor("Up for", 30000, app.main);
    check("Python app overview shows it running", ok(pyOverview), pyOverview);
    const pyPort = appPort(pyOverview);
    const pyBody = pyPort ? await httpGet(`http://127.0.0.1:${pyPort}/`) : "no port shown";
    check(
      "FastAPI app answers over HTTP",
      pyBody === '{"hello":"python","version":"3.12"}',
      pyBody,
    );
    await sleep(1500); // the Add app dialog finishes fading out
    await app.shot("06c-python-overview");
    await app.click("Console", "nav a");
    const pyOut = await app.waitFor("Uvicorn running on", 20000, app.main);
    check("console shows uvicorn's output", ok(pyOut), pyOut);
    await app.click("Commands", "[aria-label='Console view'] button, [role=radio], button");
    await sleep(500);
    await app.focus("input[aria-label='Run a command']");
    await app.typeText(
      `python -c "import fastapi, sys; print('venv-' + fastapi.__version__, sys.prefix.endswith('.venv'))"`,
    );
    await app.key("Enter", "Enter", 13);
    const pyCmd = await app.waitFor("venv-0.115.0 True", 30000, () =>
      app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console commands run in the app's .venv", ok(pyCmd), pyCmd);
    await app.shot("06c-python-console");
    await app.click("Overview", "nav a");
    await sleep(500);
    await app.click("Stop", "header button, main button");
    check("Python app stops", ok(await app.waitFor(/Stopped/, 30000, app.text)));
    // Back to the Node app, which the rest of the walkthrough works on.
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.waitFor("Up for", 30000, app.main);
  }

  // 6d. A Go app: detected from go.mod, built with a managed Go (recorded as 06d-go-app.gif).
  if (!process.env.SKIP_GO) {
    const stopGo = await app.record("06d-go-app");
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await sleep(600);
    await app.fillLabel("path", goDir);
    await sleep(600);
    await app.click("Look", "button[type=submit]");
    const goDetected = await app.waitFor("Looks right", 20000);
    check(
      "Go app detected as chi, needing Go 1.24 or newer",
      ok(goDetected) && goDetected.includes("using chi") && goDetected.includes("Go 1.24 or newer"),
      goDetected,
    );
    await app.shot("06d-go-detected");
    await sleep(1500);
    await app.click("Looks right");
    await app.waitFor("Make it yours");
    await sleep(800);
    await app.click("Launch", "button[type=submit]");
    const goLaunched = await app.waitFor("It keeps running", 300000);
    check("Go app launched (Go and the module downloaded, then built)", ok(goLaunched), goLaunched);
    await app.click("Open app");
    const goOverview = await app.waitFor("Up for", 30000, app.main);
    check("Go app overview shows it running", ok(goOverview), goOverview);
    const goPort = appPort(goOverview);
    const goBody = goPort ? await httpGet(`http://127.0.0.1:${goPort}/`) : "no port shown";
    check("Go app answers over HTTP", /^hello from go1\.\d+\.\d+$/.test(goBody), goBody);
    await sleep(1500);
    await stopGo();
    await app.shot("06d-go-overview");
    await app.click("Code", "nav a");
    await app.waitFor("main.go", 15000, app.main);
    await app.click("main.go", "[role=treeitem]");
    const goEditor = await app.waitFor("chi.NewRouter", 15000, () =>
      app.evaluate(`document.querySelector(".cm-content")?.textContent ?? ""`),
    );
    const highlighted = await app.evaluate(
      `document.querySelectorAll(".cm-content .cm-t-keyword").length`,
    );
    check("editor highlights Go", ok(goEditor) && highlighted > 3, `${highlighted} keywords`);
    await app.shot("06d-go-code");
    await app.click("Console", "nav a");
    const goOut = await app.waitFor("listening on :", 20000, app.main);
    check("console shows the Go app's output", ok(goOut), goOut);
    await app.click("Commands", "[aria-label='Console view'] button, [role=radio], button");
    await sleep(500);
    await app.focus("input[aria-label='Run a command']");
    await app.typeText("go env GOVERSION GOMODCACHE GOTOOLCHAIN");
    await app.key("Enter", "Enter", 13);
    const goCmd = await app.waitFor(
      /go1\.\d+\.\d+[\s\S]*selfhost-full-\S*[\\/]cache[\\/]go[\\/]mod[\s\S]*local/,
      30000,
      () => app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console's go is the managed one, with the engine's module cache", ok(goCmd), goCmd);
    await app.shot("06d-go-console");
    await app.click("Overview", "nav a");
    await sleep(500);
    await app.click("Stop", "header button, main button");
    check("Go app stops", ok(await app.waitFor(/Stopped/, 30000, app.text)));
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.waitFor("Up for", 30000, app.main);
  }

  // 6e. A Spring Boot app: detected from pom.xml, built with a managed JDK and Maven (recorded).
  if (!process.env.SKIP_JAVA) {
    const stopJava = await app.record("06e-java-app");
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await sleep(600);
    await app.fillLabel("path", javaDir);
    await sleep(600);
    await app.click("Look", "button[type=submit]");
    const javaDetected = await app.waitFor("Looks right", 20000);
    check(
      "Java app detected as Spring Boot with Maven, on Java 21",
      ok(javaDetected) &&
        javaDetected.includes("Spring Boot app, built with Maven") &&
        javaDetected.includes("Java 21"),
      javaDetected,
    );
    await app.shot("06e-java-detected");
    await sleep(1500);
    await app.click("Looks right");
    await app.waitFor("Make it yours");
    await sleep(800);
    await app.click("Launch", "button[type=submit]");
    const javaLaunched = await app.waitFor("It keeps running", 600000);
    check(
      "Java app launched (JDK, Maven and libraries downloaded, then built)",
      ok(javaLaunched),
      javaLaunched,
    );
    await app.click("Open app");
    const javaOverview = await app.waitFor("Up for", 60000, app.main);
    check("Java app overview shows it running", ok(javaOverview), javaOverview);
    const javaPort = appPort(javaOverview);
    let javaBody = "";
    for (let i = 0; i < 60 && !javaBody.startsWith("hello"); i++) {
      javaBody = javaPort ? await httpGet(`http://127.0.0.1:${javaPort}/`) : "no port shown";
      if (!javaBody.startsWith("hello")) await sleep(500);
    }
    check(
      "Spring Boot answers over HTTP",
      javaBody === "hello from spring boot on java 21",
      javaBody,
    );
    await sleep(1500);
    await stopJava();
    await app.shot("06e-java-overview");
    await app.click("Code", "nav a");
    await app.waitFor("src", 15000, app.main);
    await app.click("pom.xml", "[role=treeitem]");
    await app.waitFor("spring-boot-starter-parent", 15000, () =>
      app.evaluate(`document.querySelector(".cm-content")?.textContent ?? ""`),
    );
    await app.click("Console", "nav a");
    // textContent: a long log's rows aren't all in innerText (they render lazily).
    const javaOut = await app.waitFor("Started Application", 30000, () =>
      app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console shows Spring Boot's output", ok(javaOut), javaOut);
    await app.click("Commands", "[aria-label='Console view'] button, [role=radio], button");
    await sleep(500);
    await app.focus("input[aria-label='Run a command']");
    await app.typeText("mvn -v");
    await app.key("Enter", "Enter", 13);
    const mvnOut = await app.waitFor(
      /Apache Maven 3\.9\.11[\s\S]*Java version: 21[\s\S]*selfhost-full-\S*runtimes[\\/]java/,
      60000,
      () => app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console's mvn is the managed Maven on the managed JDK", ok(mvnOut), mvnOut);
    await app.shot("06e-java-console");
    await app.click("Overview", "nav a");
    await sleep(500);
    await app.click("Stop", "header button, main button");
    check("Java app stops", ok(await app.waitFor(/Stopped/, 30000, app.text)));
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.waitFor("Up for", 30000, app.main);
  }

  // 6f. An ASP.NET Core app: detected from its .csproj, published with a managed .NET SDK (recorded).
  if (!process.env.SKIP_DOTNET) {
    const stopDotnet = await app.record("06f-dotnet-app");
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await sleep(600);
    await app.fillLabel("path", dotnetDir);
    await sleep(600);
    await app.click("Look", "button[type=submit]");
    const dotnetDetected = await app.waitFor("Looks right", 20000);
    check(
      ".NET app detected as ASP.NET Core on the .NET 10 SDK",
      ok(dotnetDetected) &&
        dotnetDetected.includes("ASP.NET Core app") &&
        dotnetDetected.includes(".NET 10.0 SDK"),
      dotnetDetected,
    );
    await app.shot("06f-dotnet-detected");
    await sleep(1500);
    await app.click("Looks right");
    await app.waitFor("Make it yours");
    await sleep(800);
    await app.click("Launch", "button[type=submit]");
    const dotnetLaunched = await app.waitFor("It keeps running", 600000);
    check(
      ".NET app launched (SDK downloaded, restored and published)",
      ok(dotnetLaunched),
      dotnetLaunched,
    );
    await app.click("Open app");
    const dotnetOverview = await app.waitFor("Up for", 60000, app.main);
    check(".NET app overview shows it running", ok(dotnetOverview), dotnetOverview);
    const dotnetPort = appPort(dotnetOverview);
    let dotnetBody = "";
    for (let i = 0; i < 60 && !dotnetBody.startsWith("hello"); i++) {
      dotnetBody = dotnetPort ? await httpGet(`http://127.0.0.1:${dotnetPort}/`) : "no port shown";
      if (!dotnetBody.startsWith("hello")) await sleep(500);
    }
    check(
      "ASP.NET Core answers over HTTP",
      dotnetBody === "hello from asp.net core on .NET 10",
      dotnetBody,
    );
    await sleep(1500);
    await stopDotnet();
    await app.shot("06f-dotnet-overview");
    await app.click("Code", "nav a");
    await app.waitFor("Program.cs", 15000, app.main);
    await app.click("Program.cs", "[role=treeitem]");
    const csharpTokens = await app.waitFor(/^[1-9]/, 15000, () =>
      app.evaluate(
        `String(document.querySelectorAll(".cm-content .cm-t-keyword, .cm-content .cm-t-string").length)`,
      ),
    );
    check("Program.cs opens with C# highlighting", ok(csharpTokens), csharpTokens);
    await app.shot("06f-dotnet-code");
    await app.click("Console", "nav a");
    const dotnetOut = await app.waitFor("Application started", 30000, () =>
      app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console shows ASP.NET Core's output", ok(dotnetOut), dotnetOut);
    await app.click("Commands", "[aria-label='Console view'] button, [role=radio], button");
    await sleep(500);
    await app.focus("input[aria-label='Run a command']");
    await app.typeText("dotnet --info");
    await app.key("Enter", "Enter", 13);
    const infoOut = await app.waitFor(
      /Base Path:\s*\S*selfhost-full-\S*runtimes[\\/]dotnet[\\/]10\.0\.\d+/,
      60000,
      () => app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console's dotnet is the managed .NET SDK", ok(infoOut), infoOut);
    await app.shot("06f-dotnet-console");
    await app.click("Overview", "nav a");
    await sleep(500);
    await app.click("Stop", "header button, main button");
    check(".NET app stops", ok(await app.waitFor(/Stopped/, 30000, app.text)));
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.waitFor("Up for", 30000, app.main);
  }

  // 6g. Git: start a repository, commit, see a diff, branch, publish; clone in Add app (recorded).
  if (!process.env.SKIP_GIT) {
    const stopGit = await app.record("06g-git");
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.click("Git", "nav a");
    const notRepo = await app.waitFor("isn't in a Git repository", 15000, app.main);
    check("Git tab offers to start a repository", ok(notRepo), notRepo);
    await sleep(800);
    await app.click("Start a repository", "main button");
    const who = await app.waitFor("Who's committing?", 15000, app.main);
    check("first commit asks for a name and email", ok(who), who);
    await app.fillLabel("Name", "Ada Lovelace");
    await app.fillLabel("Email", "ada@example.com");
    await sleep(500);
    await app.click("Save", "main button");
    await app.waitFor("As Ada Lovelace", 15000, app.main);
    const firstDiff = await app.waitFor(/notes\.txt[\s\S]*\+/, 15000, app.main);
    check("new files are listed with their contents as a diff", ok(firstDiff), firstDiff);
    await app.focus("textarea[aria-label='Commit message']");
    await app.typeText("First version");
    await sleep(500);
    await app.shot("06g-git-first-commit");
    await app.click("Commit all", "main button");
    const committed = await app.waitFor("Nothing changed", 20000, app.main);
    check("first commit made; nothing left to commit", ok(committed), committed);
    const log1 = gitHere(appDir, "log", "--format=%an <%ae> %s");
    check(
      "the commit is real, by the name given",
      log1.stdout.trim() === "Ada Lovelace <ada@example.com> First version",
      log1.stdout + log1.stderr,
    );

    // An edit made outside the app shows up on its own.
    fs.writeFileSync(
      path.join(appDir, "server.js"),
      fs
        .readFileSync(path.join(appDir, "server.js"), "utf8")
        .replace("hello from the full walkthrough", "hello from git"),
    );
    const edited = await app.waitFor(
      /hello from the full walkthrough[\s\S]*hello from git/,
      20000,
      app.main,
    );
    check("a changed file shows what changed, line by line", ok(edited), edited);
    await sleep(1000);
    await app.shot("06g-git-diff");
    await app.evaluate(`document.querySelector("main [aria-label='Stage']")?.click()`);
    await app.waitFor(/Staged\s*1/, 15000, app.main);
    await app.focus("textarea[aria-label='Commit message']");
    await app.typeText("Change the greeting");
    await app.click("Commit 1 staged", "main button");
    await app.waitFor("Nothing changed", 20000, app.main);

    // A new branch, from the branch menu.
    await app.evaluate(
      `(() => { const t = [...document.querySelectorAll("main button[aria-haspopup]")].find((b) => b.textContent.includes("main")); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
    );
    await sleep(500);
    await app.click("New branch", "[role=menuitem]");
    await app.waitFor("Create and switch", 10000);
    await app.typeText("feature/greeting");
    await sleep(400);
    await app.click("Create and switch", "[role=dialog] button");
    const branched = await app.waitFor("feature/greeting", 15000, app.main);
    check("new branch created and switched to", ok(branched), branched);

    // Publish to a remote: a bare repository standing in for GitHub.
    const bare = path.join(tmp, "remote.git");
    gitHere(tmp, "init", "-q", "--bare", bare);
    gitHere(appDir, "remote", "add", "origin", bare);
    await app.waitFor("Publish", 10000, app.main);
    await sleep(3500); // the tab notices the remote on its next poll
    await app.click("Publish", "main button");
    // Said as a toast, outside <main>.
    const pushed = await app.waitFor("Pushed.", 30000, app.text);
    check("branch published to the remote", ok(pushed), pushed);
    const remoteLog = gitHere(bare, "log", "--format=%s", "feature/greeting");
    check(
      "the remote has both commits",
      remoteLog.stdout.trim() === "Change the greeting\nFirst version",
      remoteLog.stdout + remoteLog.stderr,
    );
    await sleep(800);
    await app.click("History", "main button");
    const history = await app.waitFor(/Change the greeting[\s\S]*First version/, 15000, app.main);
    check("history lists the commits", ok(history), history);
    await sleep(1200);
    await app.shot("06g-git-history");
    await stopGit();

    // Push-to-deploy with a webhook (ADR-0034): turn it on, make a webhook, and call it signed,
    // as a Git host would, on the engine's own socket.
    await app.click("", "button[aria-label='App settings']");
    await app.waitFor("Name, color and icon.");
    await app.click("Automatic deployments", "nav[aria-label='App settings sections'] button");
    await app.waitFor("New commits on Git", 10000, app.dialog);
    await app.click("", "[role=dialog] button[aria-label='New commits on Git']");
    await sleep(400);
    await app.click("Pull and deploy them", "[role=option]");
    await app.waitFor("Make a webhook", 15000, app.dialog);
    await app.click("Make a webhook", "[role=dialog] button");
    const made = await app.waitFor(
      /Payload URL[\s\S]*\/hooks\/[\w-]{20,}[\s\S]*Secret[\s\S]*[0-9a-f]{64}/,
      15000,
      app.dialog,
    );
    check("a webhook gets an address and a secret, shown once", ok(made), made);
    const hookPath = /\/hooks\/[\w-]{20,}/.exec(made)?.[0] ?? "";
    const hookSecret = /[0-9a-f]{64}/.exec(made)?.[0] ?? "";
    const payload = JSON.stringify({ zen: "Keep it logically awesome." });
    const status = await new Promise((resolve) => {
      const req = http.request(
        {
          socketPath: pipe,
          path: hookPath,
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-github-event": "ping",
            "x-hub-signature-256": `sha256=${crypto.createHmac("sha256", hookSecret).update(payload).digest("hex")}`,
          },
        },
        (res) => resolve(res.statusCode),
      );
      req.on("error", (e) => resolve(`error: ${e.message}`));
      req.end(payload);
    });
    check("the engine accepts a signed call to the webhook", status === 200, String(status));
    const called = await app.waitFor("Last called", 20000, app.dialog);
    check("the webhook says when it was last called", ok(called), called);
    await app.shot("06g-git-webhook");
    await app.closeDialog();
    await sleep(500);

    // Clone a public repository as a new app (real network).
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await app.click("From Git", "[role=dialog] button");
    await app.waitFor("Repository address", 10000);
    await app.fillLabel("Repository address", "https://github.com/octocat/Hello-World.git");
    await app.fillLabel("Put it in", tmp);
    await sleep(500);
    await app.shot("06g-git-clone");
    await app.click("Clone and look", "[role=dialog] button");
    // Hello-World is only a README: nothing is recognised, so Add app asks how to run it.
    const cloned = await app.waitFor(/Tell us how to run it|Here's what we found/, 120000);
    check(
      "a repository is cloned from its address, then looked at",
      ok(cloned) && fs.existsSync(path.join(tmp, "Hello-World", "README")),
      cloned,
    );
    await app.closeDialog();
    await app.click("Overview", "nav a");
    await app.waitFor("Up for", 30000, app.main);
  }

  // 6h. A Sinatra app: detected from its Gemfile, gems installed with a managed Ruby (recorded).
  if (!process.env.SKIP_RUBY) {
    const stopRuby = await app.record("06h-ruby-app");
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await sleep(600);
    await app.fillLabel("path", rubyDir);
    await sleep(600);
    await app.click("Look", "button[type=submit]");
    const rubyDetected = await app.waitFor("Looks right", 20000);
    check(
      "Ruby app detected as Sinatra on Ruby 3.4",
      ok(rubyDetected) && rubyDetected.includes("Sinatra app") && rubyDetected.includes("Ruby 3.4"),
      rubyDetected,
    );
    await app.shot("06h-ruby-detected");
    await sleep(1500);
    await app.click("Looks right");
    await app.waitFor("Make it yours");
    await sleep(800);
    await app.click("Launch", "button[type=submit]");
    const rubyLaunched = await app.waitFor("It keeps running", 600000);
    check("Ruby app launched (Ruby downloaded, gems installed)", ok(rubyLaunched), rubyLaunched);
    await app.click("Open app");
    const rubyOverview = await app.waitFor("Up for", 60000, app.main);
    check("Ruby app overview shows it running", ok(rubyOverview), rubyOverview);
    const rubyPort = appPort(rubyOverview);
    let rubyBody = "";
    for (let i = 0; i < 60 && !rubyBody.startsWith("hello"); i++) {
      rubyBody = rubyPort ? await httpGet(`http://127.0.0.1:${rubyPort}/`) : "no port shown";
      if (!rubyBody.startsWith("hello")) await sleep(500);
    }
    check("Sinatra answers over HTTP", rubyBody === "hello from sinatra on ruby 3.4", rubyBody);
    check(
      "gems are in the app's vendor/bundle, Puma's C extension built",
      fs.existsSync(path.join(rubyDir, "vendor", "bundle", "ruby", "3.4.0", "gems", "puma-6.4.3")),
    );
    await sleep(1500);
    await stopRuby();
    await app.shot("06h-ruby-overview");
    await app.click("Code", "nav a");
    await app.waitFor("app.rb", 15000, app.main);
    await app.click("app.rb", "[role=treeitem]");
    const rubyTokens = await app.waitFor(/^[1-9]/, 15000, () =>
      app.evaluate(
        `String(document.querySelectorAll(".cm-content .cm-t-keyword, .cm-content .cm-t-string").length)`,
      ),
    );
    check("app.rb opens with Ruby highlighting", ok(rubyTokens), rubyTokens);
    await app.shot("06h-ruby-code");
    await app.click("Console", "nav a");
    const rubyOut = await app.waitFor(/Listening on|has taken the stage/, 30000, () =>
      app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console shows Puma's output", ok(rubyOut), rubyOut);
    await app.click("Commands", "[aria-label='Console view'] button, [role=radio], button");
    await sleep(500);
    await app.focus("input[aria-label='Run a command']");
    await app.typeText("gem env");
    await app.key("Enter", "Enter", 13);
    const gemEnv = await app.waitFor(
      /RUBY EXECUTABLE:\s*\S*selfhost-full-\S*runtimes[\\/]ruby[\\/]3\.4\.\d+/,
      60000,
      () => app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console's Ruby is the managed one", ok(gemEnv), gemEnv);
    await app.shot("06h-ruby-console");
    await app.click("Overview", "nav a");
    await sleep(500);
    await app.click("Stop", "header button, main button");
    check("Ruby app stops", ok(await app.waitFor(/Stopped/, 30000, app.text)));
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.waitFor("Up for", 30000, app.main);
  }

  // 6i. A Slim app: detected from composer.json, packages installed with a managed PHP and Composer (recorded).
  if (!process.env.SKIP_PHP) {
    const stopPhp = await app.record("06i-php-app");
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await sleep(600);
    await app.fillLabel("path", phpDir);
    await sleep(600);
    await app.click("Look", "button[type=submit]");
    const phpDetected = await app.waitFor("Looks right", 20000);
    check(
      "PHP app detected as Slim on PHP 8.4",
      ok(phpDetected) && phpDetected.includes("Slim app") && phpDetected.includes("PHP 8.4"),
      phpDetected,
    );
    await app.shot("06i-php-detected");
    await sleep(1500);
    await app.click("Looks right");
    await app.waitFor("Make it yours");
    await sleep(800);
    await app.click("Launch", "button[type=submit]");
    const phpLaunched = await app.waitFor("It keeps running", 600000);
    check(
      "PHP app launched (PHP and Composer downloaded, packages installed)",
      ok(phpLaunched),
      phpLaunched,
    );
    await app.click("Open app");
    const phpOverview = await app.waitFor("Up for", 60000, app.main);
    check("PHP app overview shows it running", ok(phpOverview), phpOverview);
    const phpPort = appPort(phpOverview);
    let phpBody = "";
    for (let i = 0; i < 60 && !phpBody.startsWith("hello"); i++) {
      phpBody = phpPort ? await httpGet(`http://127.0.0.1:${phpPort}/`) : "no port shown";
      if (!phpBody.startsWith("hello")) await sleep(500);
    }
    check("Slim answers over HTTP", phpBody === "hello from slim on php 8.4", phpBody);
    check(
      "packages are in the app's vendor folder",
      fs.existsSync(path.join(phpDir, "vendor", "slim", "slim", "Slim", "App.php")),
    );
    await sleep(1500);
    await stopPhp();
    await app.shot("06i-php-overview");
    await app.click("Code", "nav a");
    await app.waitFor("public", 15000, app.main);
    await app.click("public", "[role=treeitem]");
    await sleep(500);
    await app.click("index.php", "[role=treeitem]");
    const phpTokens = await app.waitFor(/^[1-9]/, 15000, () =>
      app.evaluate(
        `String(document.querySelectorAll(".cm-content .cm-t-keyword, .cm-content .cm-t-string").length)`,
      ),
    );
    check("index.php opens with PHP highlighting", ok(phpTokens), phpTokens);
    await app.shot("06i-php-code");
    await app.click("Console", "nav a");
    const phpOut = await app.waitFor("Development Server", 30000, () =>
      app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console shows PHP's server output", ok(phpOut), phpOut);
    await app.click("Commands", "[aria-label='Console view'] button, [role=radio], button");
    await sleep(500);
    await app.focus("input[aria-label='Run a command']");
    await app.typeText("composer --version");
    await app.key("Enter", "Enter", 13);
    const composerOut = await app.waitFor(
      /Composer version 2\.11\.2[\s\S]*PHP version 8\.4\.\d+ \(\S*selfhost-full-\S*runtimes[\\/]php[\\/]8\.4\.\d+/,
      60000,
      () => app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console's Composer runs on the managed PHP", ok(composerOut), composerOut);
    await app.shot("06i-php-console");
    await app.click("Overview", "nav a");
    await sleep(500);
    await app.click("Stop", "header button, main button");
    check("PHP app stops", ok(await app.waitFor(/Stopped/, 30000, app.text)));
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.waitFor("Up for", 30000, app.main);
  }

  // 6j. A Rust program: detected from Cargo.toml, built with a managed toolchain (recorded).
  if (!process.env.SKIP_RUST) {
    const stopRust = await app.record("06j-rust-app");
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await sleep(600);
    await app.fillLabel("path", rustDir);
    await sleep(600);
    await app.click("Look", "button[type=submit]");
    const rustDetected = await app.waitFor("Looks right", 20000);
    check(
      "Rust program detected, built with stable Rust",
      ok(rustDetected) &&
        rustDetected.includes("Rust program") &&
        rustDetected.includes("stable Rust"),
      rustDetected,
    );
    await app.shot("06j-rust-detected");
    await sleep(1500);
    await app.click("Looks right");
    await app.waitFor("Make it yours");
    await sleep(800);
    await app.click("Launch", "button[type=submit]");
    const rustLaunched = await app.waitFor("It keeps running", 900000);
    check(
      "Rust program launched (toolchain downloaded, release build)",
      ok(rustLaunched),
      rustLaunched,
    );
    await app.click("Open app");
    const rustOverview = await app.waitFor("Up for", 60000, app.main);
    check("Rust program overview shows it running", ok(rustOverview), rustOverview);
    const rustPort = appPort(rustOverview);
    let rustBody = "";
    for (let i = 0; i < 60 && !rustBody.startsWith("hello"); i++) {
      rustBody = rustPort ? await httpGet(`http://127.0.0.1:${rustPort}/`) : "no port shown";
      if (!rustBody.startsWith("hello")) await sleep(500);
    }
    check(
      "Rust program answers over HTTP",
      rustBody.startsWith("hello from rust, request "),
      rustBody,
    );
    check(
      "the release binary is in .selfhost/target",
      fs.existsSync(path.join(rustDir, ".selfhost", "target", "release", "status")),
    );
    await sleep(1500);
    await stopRust();
    await app.shot("06j-rust-overview");
    await app.click("Code", "nav a");
    await app.waitFor("src", 15000, app.main);
    await app.click("src", "[role=treeitem]");
    await sleep(500);
    await app.click("main.rs", "[role=treeitem]");
    const rustTokens = await app.waitFor(/^[1-9]/, 15000, () =>
      app.evaluate(
        `String(document.querySelectorAll(".cm-content .cm-t-keyword, .cm-content .cm-t-string").length)`,
      ),
    );
    check("main.rs opens with Rust highlighting", ok(rustTokens), rustTokens);
    await app.shot("06j-rust-code");
    await app.click("Console", "nav a");
    const rustOut = await app.waitFor("status page listening", 30000, () =>
      app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console shows the program's output", ok(rustOut), rustOut);
    await app.click("Commands", "[aria-label='Console view'] button, [role=radio], button");
    await sleep(500);
    await app.focus("input[aria-label='Run a command']");
    await app.typeText("rustup show");
    await app.key("Enter", "Enter", 13);
    const rustupOut = await app.waitFor(
      /rustup home:\s*\S*selfhost-full-\S*runtimes[\\/]rust[\\/]rustup[\s\S]*stable-/,
      60000,
      () => app.evaluate(`document.querySelector("main")?.textContent ?? ""`),
    );
    check("console's rustup is the managed one", ok(rustupOut), rustupOut);
    await app.shot("06j-rust-console");
    await app.click("Overview", "nav a");
    await sleep(500);
    await app.click("Stop", "header button, main button");
    check("Rust program stops", ok(await app.waitFor(/Stopped/, 30000, app.text)));
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.waitFor("Up for", 30000, app.main);
  }

  // 6m. Motion (plans/animations): what animates and how, then a slow-motion recording.
  if (!process.env.SKIP_MOTION) {
    const CTRL = MOD;
    const style = (sel, props) =>
      app.evaluate(
        `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return "missing"; const cs = getComputedStyle(el); return ${JSON.stringify(props)}.map((p) => p.startsWith("--") ? cs.getPropertyValue(p).trim() : cs[p]).join(" | "); })()`,
      );
    /** A real mouse press on the sidebar's Add menu (a synthetic click reads as a keyboard one). */
    const openSidebarMenu = async () => {
      const at = JSON.parse(
        await app.evaluate(
          `(() => { const r = document.querySelector("aside [aria-label=Add]").getBoundingClientRect(); return JSON.stringify({ x: r.x + r.width / 2, y: r.y + r.height / 2 }); })()`,
        ),
      );
      for (const type of ["mousePressed", "mouseReleased"]) {
        await app.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
      }
    };

    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    // Ctrl+B: no slide. The header button: a 200 ms slide.
    await app.key("b", "KeyB", 66, CTRL);
    await sleep(50);
    const keyboard = await style("aside[aria-label=Sidebar]", ["transitionProperty"]);
    check("the sidebar hides at once from the keyboard", keyboard === "none", keyboard);
    await app.key("b", "KeyB", 66, CTRL);
    await sleep(300);
    await app.evaluate(`document.querySelector("[aria-label='Toggle sidebar']").click()`);
    await sleep(50);
    const button = await style("aside[aria-label=Sidebar]", [
      "transitionProperty",
      "transitionDuration",
    ]);
    // With the system's Reduce motion on (as on some CI Macs), it doesn't slide at all.
    const systemReduced = await app.evaluate(
      `matchMedia("(prefers-reduced-motion: reduce)").matches`,
    );
    check(
      systemReduced
        ? "the sidebar doesn't slide (Reduce motion is on)"
        : "the sidebar slides from the button",
      button === (systemReduced ? "none | 0.2s" : "margin | 0.2s"),
      button,
    );
    await sleep(300);
    await app.evaluate(`document.querySelector("[aria-label='Toggle sidebar']").click()`);
    await sleep(400);

    // Reduced motion: movement goes, feedback stays (a spinner still turns).
    await app.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    const reduced = await app.evaluate(
      `(() => { const s = document.createElement("span"); s.className = "animate-spin"; document.body.append(s); const spin = getComputedStyle(s).animationDuration; s.remove(); return spin + " | " + getComputedStyle(document.querySelector("aside[aria-label=Sidebar]")).transitionProperty; })()`,
    );
    check(
      "with reduced motion, spinners turn and the sidebar doesn't slide",
      reduced === "1s | none",
      reduced,
    );
    await app.send("Emulation.setEmulatedMedia", { features: [] });

    // Menus: the strong ease-out, from the trigger; out quicker than in.
    await openSidebarMenu();
    // A window behind others gets no frames, and the menu opens on one: ask for frames.
    await app.waitFor("ok", 5000, async () => {
      await app.send("Page.captureScreenshot", { format: "jpeg", quality: 10 });
      return app.evaluate(`document.querySelector("[role=menu][data-open]") ? "ok" : ""`);
    });
    const menu = await style("[role=menu][data-open]", [
      "transitionTimingFunction",
      "transitionDuration",
    ]);
    check(
      "menus open on the strong ease-out in 150 ms",
      menu.includes("cubic-bezier(0.23, 1, 0.32, 1) | 0.15s"),
      menu,
    );
    await app.key("Escape", "Escape", 27);
    await sleep(400);
    // From the keyboard, Base UI opens it instantly: Enter on the focused trigger.
    await app.focus("aside [aria-label=Add]");
    // With its text, so the button gets the click a real Enter gives it.
    for (const type of ["keyDown", "keyUp"]) {
      await app.send("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" && { text: "\r" }),
      });
    }
    await app.waitFor("ok", 5000, () =>
      app.evaluate(`document.querySelector("[role=menu][data-open]") ? "ok" : ""`),
    );
    const byKey = await app.evaluate(
      `document.querySelector("[role=menu][data-open]").getAttribute("data-instant") ?? "animated"`,
    );
    check("menus opened from the keyboard don't animate", byKey === "click", byKey);
    await app.key("Escape", "Escape", 27);
    await sleep(400);

    // Quick-open: opened from the keyboard many times an hour, so no animation.
    await app.click("Code", "nav a");
    await app.waitFor("server.js", 15000, app.main);
    await app.key("p", "KeyP", 80, CTRL);
    await app.waitFor("ok", 5000, () =>
      app.evaluate(`document.querySelector("[role=dialog][aria-label='Go to file']") ? "ok" : ""`),
    );
    const palette = await style("[role=dialog][aria-label='Go to file']", ["transitionDuration"]);
    check("quick-open has no animation", palette === "0s", palette);
    await app.key("Escape", "Escape", 27);
    await sleep(300);
    await app.click("Overview", "nav a");
    await sleep(500);

    // The add-app wizard: Next comes in from the right, Back from the left; the first step
    // doesn't (the dialog's own entrance is enough). Recorded at a tenth of the speed.
    await app.send("Animation.enable");
    await app.send("Animation.setPlaybackRate", { playbackRate: 0.1 });
    const stopMotion = await app.record("06m-motion-slow");
    await openSidebarMenu();
    await sleep(2500);
    await app.key("Escape", "Escape", 27);
    await sleep(2000);
    await app.key("n", "KeyN", 78, CTRL);
    await app.waitFor("Where's your app?");
    await sleep(3000);
    const first = await style("[role=dialog] .animate-step-in", ["animationName"]);
    await app.fillLabel("path", appDir);
    await app.click("Look", "button[type=submit]");
    await app.waitFor("Looks right", 20000);
    const forward = await style("[role=dialog] .animate-step-in", ["animationName", "--step-from"]);
    await sleep(3000);
    await app.click("Back");
    await app.waitFor("Where's your app?");
    const back = await style("[role=dialog] .animate-step-in", ["animationName", "--step-from"]);
    await sleep(3000);
    await stopMotion();
    await app.send("Animation.setPlaybackRate", { playbackRate: 1 });
    check("the wizard's first step has no extra entrance", first === "missing", first);
    check("Next brings the step in from the right", forward === "step-in | 12px", forward);
    check("Back brings it in from the left", back === "step-in | -12px", back);
    await app.closeDialog();
    await sleep(500);
  }

  // 6k. An app nothing recognises, set up by hand (ADR-0049), then changed in its settings.
  if (!process.env.SKIP_CUSTOM) {
    const stopCustom = await app.record("06k-custom-app");
    /** Types into the input with this aria-label (React only sees the native setter). */
    const setByLabel = (aria, value) =>
      app.evaluate(
        `(() => { const i = document.querySelector(${JSON.stringify(`[role=dialog] input[aria-label="${aria}"]`)}); if (!i) return "NO ${aria}"; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event("input", { bubbles: true })); return "ok"; })()`,
      );
    /** The input inside the Field whose label reads exactly `text`. */
    const setField = (text, value) =>
      app.evaluate(
        `(() => { const l = [...document.querySelectorAll("[role=dialog] label")].find((l) => l.textContent.trim() === ${JSON.stringify(text)}); const i = l && (l.querySelector("input") ?? document.getElementById(l.htmlFor)); if (!i) return "NO ${text}"; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event("input", { bubbles: true })); return "ok"; })()`,
      );
    const choose = async (aria, option) => {
      await app.click("", `[role=dialog] button[aria-label="${aria}"]`);
      await sleep(400);
      const r = await app.click(option, "[role=option]");
      await sleep(400);
      return r;
    };
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await sleep(600);
    await app.fillLabel("path", gameDir);
    await sleep(600);
    await app.click("Look", "button[type=submit]");
    const form = await app.waitFor("Tell us how to run it", 20000);
    check(
      "nothing recognised: Add app asks how to run it",
      ok(form) && form.includes("didn't recognise") && !form.includes("couldn't tell what kind"),
      form,
    );
    console.log("needs:", await choose("Needs", "None"));
    console.log("add install:", await app.click("Add a step", "[role=dialog] button"));
    await sleep(300);
    console.log(
      "install:",
      await setByLabel(
        "Install step 1",
        `node -e "require('fs').writeFileSync('eula.txt', 'eula=true')"`,
      ),
    );
    console.log("start:", await setField("Start", "node game.js ${PORT}"));
    console.log("answers:", await choose("Answers on", "Another kind of server"));
    await sleep(300);
    console.log("timeout:", await setField("Time to start", "120"));
    await sleep(300);
    await app.shot("06k-custom-form");
    await app.click("Use these", "[role=dialog] button[type=submit]");
    const named = await app.waitFor("Make it yours", 10000);
    check("the hand-written commands are accepted", ok(named), await app.dialog());
    await sleep(800);
    await app.click("Launch", "button[type=submit]");
    const customLaunched = await app.waitFor("It keeps running", 120000);
    check("app set up by hand launches", ok(customLaunched), customLaunched);
    await app.click("Open app");
    const customOverview = await app.waitFor("Up for", 60000, app.main);
    check("app set up by hand runs", ok(customOverview), customOverview);
    const gamePort = Number(
      /Port\s*(\d{4,5})/.exec(customOverview)?.[1] ?? appPort(customOverview),
    );
    const greeting = await new Promise((resolve) => {
      const socket = net.connect(gamePort, "127.0.0.1");
      let text = "";
      socket.on("data", (d) => (text += String(d)));
      socket.on("end", () => resolve(text));
      socket.on("error", (e) => resolve(`error: ${e.message}`));
      setTimeout(() => resolve(text || "timeout"), 5000);
    });
    check(
      "it answers over TCP on its port",
      greeting === "welcome to the world\n",
      `${gamePort}: ${greeting}`,
    );
    check(
      "its install step ran (EULA accepted)",
      fs.readFileSync(path.join(gameDir, "eula.txt"), "utf8") === "eula=true",
    );
    await app.shot("06k-custom-overview");

    // App settings → Commands: the same form, filled in; a change saves.
    await app.click("", "button[aria-label='App settings']");
    await app.waitFor("Name, color and icon.");
    await app.click("Commands", "nav[aria-label='App settings sections'] button");
    await sleep(800);
    const fields = await app.evaluate(
      `(() => { const field = (t) => { const l = [...document.querySelectorAll("[role=dialog] label")].find((l) => l.textContent.trim() === t); return (l && (l.querySelector("input") ?? document.getElementById(l.htmlFor)))?.value; }; return JSON.stringify({ start: field("Start"), timeout: field("Time to start"), answers: document.querySelector('[role=dialog] button[aria-label="Answers on"]')?.textContent, install: document.querySelector('[role=dialog] input[aria-label="Install step 1"]')?.value }); })()`,
    );
    const f = JSON.parse(fields);
    check(
      "settings show the hand-written commands",
      f.start === "node game.js ${PORT}" &&
        f.timeout === "120" &&
        /TCP/.test(f.answers ?? "") &&
        (f.install ?? "").includes("eula=true"),
      fields,
    );
    console.log("timeout edit:", await setField("Time to start", "90"));
    await sleep(300);
    await app.click("Save commands", "[role=dialog] button");
    const savedCmds = await app.waitFor(
      "Restart the app to use the new commands",
      10000,
      app.dialog,
    );
    check("a change to them saves", ok(savedCmds), savedCmds);
    await app.shot("06k-custom-settings");
    await app.closeDialog();
    await sleep(500);
    await stopCustom();
    await app.click("Stop", "header button, main button");
    check("app set up by hand stops", ok(await app.waitFor(/Stopped/, 30000, app.text)));
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.waitFor("Up for", 30000, app.main);
  }

  // 7. Every settings page.
  await app.click("Settings", "aside button");
  await app.waitFor("Color scheme");
  const pages = {
    Appearance: "Color scheme",
    Shortcuts: "Ctrl",
    Members: "Ada",
    Roles: "Admin",
    // This device, under its masked name (the computer's name never shows in screenshots).
    Devices: "this-computer",
    "Phone app": "Get the app",
    Activity: /owner|claimed|Ada/i,
    Tools: "What works here",
    "Remote access": "Only this computer",
    Backups: "Passphrase",
    About: /version|Version/,
  };
  for (const [page, needle] of Object.entries(pages)) {
    const r = await app.click(page, "nav[aria-label='Settings sections'] button");
    const s = await app.waitFor(needle, 10000, app.dialog);
    check(`settings: ${page}`, r === "ok" && ok(s), `${r}\n${s}`);
    if (page === "Tools") {
      await sleep(1500);
      step("tools", await app.dialog());
      await app.shot("08-tools");
    }
  }
  // Backups (ADR-0051): set a passphrase, back up, then restore: the engine restarts on it.
  if (!process.env.SKIP_BACKUPS) {
    await app.click("Backups", "nav[aria-label='Settings sections'] button");
    await app.waitFor("Passphrase", 10000, app.dialog);
    const typeInto = async (label, text) => {
      const field = await app.evaluate(
        `(() => { const l = [...document.querySelectorAll("[role=dialog] label")].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)})); const i = l?.querySelector("input"); if (!i) return "NO"; i.focus(); return "ok"; })()`,
      );
      if (field === "ok") await app.typeText(text);
      return field;
    };
    console.log("passphrase:", await typeInto("Passphrase", "walkthrough passphrase"));
    console.log("again:", await typeInto("Type it again", "walkthrough passphrase"));
    await app.click("Save passphrase", "[role=dialog] button");
    await app.waitFor("Change", 10000, app.dialog);
    await app.click("Back up now", "[role=dialog] button");
    const listed = await app.waitFor(/By hand/, 30000, app.dialog);
    check("a backup is made and listed", ok(listed), listed);
    await app.shot("09c-backups");
    const pidBefore = enginePid();
    await app.click("Restore", "[role=dialog] button");
    await app.waitFor("The backup's passphrase", 10000, app.dialog);
    await typeInto("The backup's passphrase", "walkthrough passphrase");
    await app.click("Restore backup", "[role=dialog] button");
    // The engine stops, the app starts it again and reloads on the restored workspace.
    let pidAfter;
    for (let i = 0; i < 120; i++) {
      await sleep(500);
      pidAfter = enginePid();
      if (pidAfter && pidAfter !== pidBefore) break;
    }
    check(
      "restoring restarts the engine",
      !!pidAfter && pidAfter !== pidBefore,
      `${pidBefore} → ${pidAfter}`,
    );
    const back = await app.waitFor("hello-app", 60000, app.text);
    check("the app comes back on the restored workspace", ok(back), back.slice(0, 300));
    await sleep(1500);
    await app.click("Settings", "aside button");
    await app.waitFor("Color scheme", 15000);
  }

  // Appearance: switch the theme and see it applied.
  await app.click("Appearance", "nav[aria-label='Settings sections'] button");
  await sleep(300);
  const before = await app.evaluate(`getComputedStyle(document.body).backgroundColor`);
  // The app follows the OS scheme until one is picked: switch to the one not showing.
  const wasDark = await app.evaluate(`document.documentElement.classList.contains("dark")`);
  const dark = await app.click(
    wasDark ? "Light" : "Dark",
    "[role=dialog] button, [role=dialog] [role=radio]",
  );
  await sleep(600);
  const after = await app.evaluate(`getComputedStyle(document.body).backgroundColor`);
  check(
    "theme switch changes the page",
    dark === "ok" && before !== after,
    `${dark} ${before} → ${after}`,
  );
  await app.shot("09-appearance-dark");
  await app.click("System", "[role=dialog] button, [role=dialog] [role=radio]");
  await app.closeDialog();

  // 8. Docker (real `docker` here, which may be Podman).
  const dockerHere =
    !process.env.SKIP_DOCKER &&
    spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { encoding: "utf8" })
      .status === 0;
  if (dockerHere) {
    dockerUsed = true;
    containersBefore = ourContainers();
    await app.evaluate(
      `(() => { const a = [...document.querySelectorAll("aside a")].find(a => a.textContent.includes("hello-app")); a.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 80, clientY: 160 })); })()`,
    );
    await sleep(500);
    await app.click("Settings…", "[role=menuitem]");
    await app.waitFor("Name, color and icon.");
    await app.click("Running", "nav[aria-label='App settings sections'] button");
    await app.waitFor("Runs on");
    await app.click("", "button[aria-label='Runs on']");
    await sleep(400);
    const disabled = await app.evaluate(
      `[...document.querySelectorAll("[role=option]")].find(o => o.textContent.includes("Docker"))?.getAttribute("aria-disabled") ?? "false"`,
    );
    check("Docker can be chosen (the engine sees docker)", disabled !== "true", disabled);
    await app.click("Docker", "[role=option]");
    await sleep(800);
    const confirm = await app.waitFor("Run this app in Docker?", 8000);
    if (ok(confirm)) await app.click("Stop and switch");
    const switched = await app.waitFor("Memory limit", 10000);
    check("app switched to Docker", ok(switched), `${confirm}\n${switched}`);
    await app.closeDialog();
    await app.click("Start", "header button, main button");
    const inDocker = await app.waitFor("In its Docker container", 300000, app.main);
    check("app runs in a container", ok(inDocker), inDocker);
    await sleep(6000);
    const dv = await app.main();
    step("docker overview", dv);
    await app.shot("10-docker-overview");
    const dport = appPort(dv) || appPort(await app.text());
    const dbody = dport ? await httpGet(`http://127.0.0.1:${dport}/`) : "no port shown";
    // The Git part commits a new greeting, which the container serves.
    const greeting = process.env.SKIP_GIT ? "hello from the full walkthrough" : "hello from git";
    check("container answers over HTTP", dbody.includes(greeting), dbody);
    check("container stats shown", dv.includes("In its Docker container"), dv);
    await app.click("Console", "nav a");
    const dlog = await app.waitFor("listening on", 20000, app.main);
    check("container logs in the console", ok(dlog), dlog);
    await app.shot("11-docker-console");
  } else {
    console.log("\n(docker isn't usable here: Docker part skipped)");
  }

  // Groups made on this device by an older version: the next start moves them to the engine.
  await app.evaluate(
    `localStorage.setItem("selfhost:sidebar-groups", JSON.stringify({ ${JSON.stringify(connId)}: [{ id: "old", name: "Old group", color: null, collapsed: false, projectIds: [${JSON.stringify(projId)}] }] })); "ok"`,
  );

  // 8b. A database in Docker (ADR-0053): add Redis, connect hello-app to it, remove it with its data.
  if (dockerHere && !process.env.SKIP_DATABASES) {
    const volumesBefore = spawnSync(
      "docker",
      ["volume", "ls", "-q", "--filter", "name=selfhost-"],
      {
        encoding: "utf8",
      },
    )
      .stdout.split("\n")
      .filter(Boolean);
    let opened = await app.click("New app");
    if (opened !== "ok") {
      await app.evaluate(
        `(() => { const t = document.querySelector("aside [aria-label=Add]"); for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); })()`,
      );
      await sleep(300);
      opened = await app.click("New app", "[role=menuitem]");
    }
    await app.waitFor("Where's your app?");
    await app.click("A database", "[role=dialog] button, [role=dialog] [role=radio]");
    await app.waitFor("Add a database", 10000, app.dialog);
    await app.click("Redis", "[role=dialog] [role=radio]");
    await app.click("Add database", "[role=dialog] button[type=submit]");
    const dbRunning = await app.waitFor("It keeps running", 300000);
    check("a Redis database is added and runs in Docker", ok(dbRunning), dbRunning);
    await app.shot("10b-database-launched");
    await app.closeDialog();
    await sleep(800);
    await app.click("hello-app", "aside a");
    await app.waitFor("hello-app", 10000, app.main);
    await app.click("", "button[aria-label='App settings']");
    await app.waitFor("Name, color and icon.");
    await app.click("Environment", "nav[aria-label='App settings sections'] button");
    await app.waitFor("Connect a database", 10000, app.dialog);
    await app.click("Connect", "[role=dialog] button");
    const connected = await app.waitFor("REDIS_URL", 15000, app.dialog);
    check("connecting gives the app REDIS_URL", ok(connected), connected);
    await app.shot("10c-database-connected");
    await app.closeDialog();
    await sleep(600);
    await app.click("Redis", "aside a");
    await app.waitFor("Redis", 10000, app.main);
    await app.click("", "button[aria-label='App settings']");
    await app.waitFor("Name, color and icon.");
    await app.click("Danger zone", "nav[aria-label='App settings sections'] button");
    await app.click("", "[role=dialog] [role=switch][aria-label='Delete its data too']");
    await sleep(300);
    const dataSwitch = await app.evaluate(
      `document.querySelector("[role=dialog] [role=switch][aria-label='Delete its data too']")?.getAttribute("aria-checked")`,
    );
    check("deleting its data is chosen", dataSwitch === "true", String(dataSwitch));
    await app.click("Remove…", "[role=dialog] button");
    await sleep(500);
    await app.click("Remove app", "[role=alertdialog] button, [role=dialog] button");
    const sidebarHasRedis = () =>
      app.evaluate(
        `[...document.querySelectorAll("aside a")].some((a) => a.textContent.trim() === "Redis")`,
      );
    let still = true;
    for (let i = 0; i < 60 && still; i++) {
      await sleep(500);
      still = await sidebarHasRedis();
    }
    const volumesAfter = spawnSync("docker", ["volume", "ls", "-q", "--filter", "name=selfhost-"], {
      encoding: "utf8",
    })
      .stdout.split("\n")
      .filter(Boolean);
    check(
      "the database is removed with its data",
      !still && volumesAfter.length === volumesBefore.length,
      `sidebar has Redis: ${still}; volumes ${volumesBefore.length} → ${volumesAfter.length}`,
    );
  }

  // 9. Quit: the engine keeps running, and so does the app.
  const pidBefore = enginePid();
  const errs1 = app.errors();
  await app.quit();
  await sleep(1500);
  check("engine keeps running after the app quits", Boolean(pidBefore) && alive(pidBefore));

  // 10. Reopen: the workspace is listed and opens.
  app = await openApp("second");
  // It reopens the last workspace.
  const back = await app.waitFor("hello-app", 20000);
  check("no second engine started", enginePid() === pidBefore);
  check("workspace opens with the app in it", ok(back), back);
  const imported = await waitGroup("Old group");
  check(
    "a device-only group from an older version is moved to the engine",
    imported,
    await app.evaluate(
      `document.querySelector("aside")?.innerText + " | " + localStorage.getItem("selfhost:sidebar-groups")`,
    ),
  );
  check(
    "and this device's copy is gone (the sidebar shows the engine's)",
    // Compared in the page: evaluate() turns null into undefined.
    (await app.evaluate(`localStorage.getItem("selfhost:sidebar-groups") === null`)) === true,
  );
  const errs2 = app.errors();

  // 10b. The keychain lost the key the saved token was sealed with (a new login session on some
  // Linux desktops), or there is no keychain: the app signs in again on its own, as the same
  // device, instead of asking to pair again.
  await app.quit();
  const vaultFile = path.join(tmp, "client", "connections.json");
  const vault = JSON.parse(fs.readFileSync(vaultFile, "utf8"));
  const sealed = vault.connections.some((c) => c.refreshToken);
  for (const c of vault.connections) {
    if (c.refreshToken)
      c.refreshToken = Buffer.from("sealed with a key that's gone").toString("base64");
  }
  fs.writeFileSync(vaultFile, JSON.stringify(vault));
  app = await openApp("after-keychain-reset");
  const signedIn = await app.waitFor("hello-app", 20000);
  check(
    `signs in again by itself after a keychain reset (${sealed ? "keychain" : "no keychain"})`,
    ok(signedIn) && !(await app.text()).includes("paired again"),
    signedIn,
  );
  const resealed = JSON.parse(fs.readFileSync(vaultFile, "utf8")).connections[0];
  check("same device as before", resealed?.deviceId === vault.connections[0]?.deviceId);
  await app.shot("10b-signed-in-again");

  // 11. Stop the app and the engine, reopen without auto-start, use the button.
  await app.click("hello-app", "aside a");
  await sleep(800);
  await app.click("Stop", "header button, main button");
  // Stopped for real: the header offers Start again (not Restart).
  await app.waitFor(/(^|\n)Start(\n|$)/, 60000, app.text);
  await app.quit();
  process.kill(pidBefore);
  for (let i = 0; i < 50 && alive(pidBefore); i++) await sleep(200);
  check("engine stopped for the next step", !alive(pidBefore));

  app = await openApp("third", { SELFHOST_NO_ENGINE_START: "1" });
  const down = await app.waitFor("This computer's engine is stopped", 20000);
  check("workspace says its engine is stopped", ok(down), down);
  await app.shot("12-engine-down");
  const btn = await app.click("Start the engine");
  check("Start the engine button shown", btn === "ok", btn);
  const startedAgain = await app.waitFor("hello-app", 45000);
  check("button starts the engine", ok(startedAgain) && alive(enginePid()), startedAgain);
  await app.shot("13-engine-started");
  const errs3 = app.errors();

  const errors = [...errs1, ...errs2, ...errs3];
  console.log(`\n=== renderer errors ===\n${errors.length ? errors.join("\n") : "none"}`);
} catch (error) {
  check("walkthrough ran to the end", false, error.stack);
} finally {
  await app?.quit().catch(() => {});
  // Only what this run started: its engine, its supervisor (and the apps under it), its containers.
  const pid = enginePid();
  if (pid && alive(pid)) {
    process.kill(pid);
    // Wait for it to exit, so it can't restart a container after the cleanup below.
    for (let i = 0; i < 100 && alive(pid); i++) await sleep(100);
  }
  try {
    const sup = await SupervisorClient.connect(supPipe);
    process.kill(sup.supervisorPid);
    sup.close();
  } catch {
    // never started
  }
  if (dockerUsed) {
    // Containers that appeared during this run: they belong to its throwaway workspace.
    const fresh = ourContainers().filter((c) => !containersBefore.includes(c));
    if (fresh.length) spawnSync("docker", ["rm", "-f", ...fresh], { stdio: "ignore" });
    console.log(`removed ${fresh.length} container(s) this run started`);
  }
  await sleep(1500);
  fs.rmSync(tmp, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok);
  console.log(
    `\n${results.length - failed.length}/${results.length} passed` +
      (failed.length ? `\nFailed:\n- ${failed.map((r) => r.name).join("\n- ")}` : ""),
  );
  console.log(`Screenshots: ${shots}`);
  process.exitCode = failed.length ? 1 : 0;
}
