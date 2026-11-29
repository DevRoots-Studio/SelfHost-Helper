// Adds an app, switches it to Docker with CPU and memory limits, and checks the overview and console.
// node scripts/walkthroughs/docker.mjs <repo> <shots dir> <fake docker dir>
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
const root = path.resolve(process.argv[2]);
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
const pipe = pipeFor(`selfhost-apps-ui-${process.pid}`);
const supPipe = pipeFor(`selfhost-apps-ui-${process.pid}-supervisor`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-apps-ui-"));
const appDir = path.join(tmp, "hello-app");
fs.mkdirSync(appDir);
fs.writeFileSync(
  path.join(appDir, "package.json"),
  JSON.stringify({ name: "hello-app", version: "1.0.0", scripts: { start: "node server.js" } }),
);
fs.writeFileSync(
  path.join(appDir, "server.js"),
  `require("http").createServer((q, s) => s.end("hello from the smoke app")).listen(process.env.PORT, () => console.log("listening on " + process.env.PORT));`,
);
fs.writeFileSync(
  path.join(appDir, "notes.txt"),
  ["first line", "second line", ""].join(String.fromCharCode(13, 10)),
);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
function start(cmd, args, env, cwd) {
  const c = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  c.log = "";
  c.stdout.on("data", (d) => (c.log += d));
  c.stderr.on("data", (d) => (c.log += d));
  procs.push(c);
  return c;
}
const daemon = start(process.execPath, [path.join(root, "apps/daemon/dist/main.js")], {
  SELFHOST_DATA_DIR: path.join(tmp, "daemon"),
  SELFHOST_LISTEN: `pipe:${pipe}`,
  SELFHOST_SUPERVISOR_PIPE: supPipe,
  SELFHOST_NODE_MIRROR: "http://127.0.0.1:9",
  // The stand-in docker.exe first on PATH; its state in this run's temp folder.
  [Object.keys(process.env).find((k) => k.toUpperCase() === "PATH")]:
    path.resolve(process.argv[4]) + path.delimiter + process.env.PATH,
  FAKE_DOCKER_DIR: path.join(tmp, "docker"),
  FAKE_DOCKER_NODE: process.execPath,
});
for (let i = 0; i < 50 && !daemon.log.includes("listening on"); i++) await sleep(200);
const port = 9300 + (process.pid % 500);
const app = start(
  electron,
  [".", `--remote-debugging-port=${port}`, `--user-data-dir=${path.join(tmp, "client")}`],
  { SELFHOST_LOCAL_PIPE: pipe, ELECTRON_ENABLE_LOGGING: "1" },
  path.join(root, "apps/client"),
);
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(300);
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(
      (t) => t.type === "page",
    );
  } catch {
    // not ready yet, or already gone
  }
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  pending.get(m.id)?.(m);
});
const evaluate = (expression) =>
  new Promise((resolve) => {
    const n = ++id;
    pending.set(n, (m) => resolve(m.result?.result?.value ?? m.result?.exceptionDetails?.text));
    ws.send(
      JSON.stringify({
        id: n,
        method: "Runtime.evaluate",
        params: { expression, awaitPromise: true, returnByValue: true },
      }),
    );
  });
const text = () => evaluate("document.body.innerText");
const waitFor = async (needle, ms = 15000) => {
  for (let t = 0; t < ms; t += 200) {
    const s = await text();
    if (s.includes(needle)) return s;
    await sleep(200);
  }
  return `TIMEOUT waiting for "${needle}":\n` + (await text());
};
const step = (title, s) => console.log(`\n=== ${title} ===\n${s.trim().slice(0, 900)}`);
const click = (label, sel = "button, a") =>
  evaluate(
    `(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})); if (!el) return "NO " + ${JSON.stringify(label)}; el.click(); return "ok"; })()`,
  );
const type = (labelText, value) =>
  evaluate(
    `(() => { const l = [...document.querySelectorAll("label")].find((l) => l.textContent.includes(${JSON.stringify(labelText)})); const i = l.querySelector("input") ?? document.getElementById(l.htmlFor); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event("input", { bubbles: true })); return "ok"; })()`,
  );

const shots = path.resolve(process.argv[3]);
fs.mkdirSync(shots, { recursive: true });
const press = (key) =>
  evaluate(
    `(document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true }))`,
  );
// Public screenshots: the Windows account name never shows.
const redact = () =>
  evaluate(
    `(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { n.nodeValue = n.nodeValue.replace(/([A-Za-z]:[\\\\/]Users[\\\\/])[^\\\\/\\s]+/g, "$1you"); } })()`,
  );
const shot = async (name) => {
  await redact();
  const n = ++id;
  const data = await new Promise((resolve) => {
    pending.set(n, (m) => resolve(m.result?.data));
    ws.send(JSON.stringify({ id: n, method: "Page.captureScreenshot", params: { format: "png" } }));
  });
  if (data) fs.writeFileSync(path.join(shots, name + ".png"), Buffer.from(data, "base64"));
};
const check = (name, ok, detail = "") => console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`);
const pick = async (label, option) => {
  console.log(`open ${label}:`, await click("", `button[aria-label='${label}']`));
  await sleep(400);
  console.log(`pick ${option}:`, await click(option, "[role=option]"));
  await sleep(800);
};
const mainText = () => evaluate(`document.querySelector("main")?.innerText ?? ""`);
try {
  await evaluate(`window.resizeTo?.(1360, 860)`);
  await waitFor("Become the owner");
  await evaluate(
    `(() => { const i = document.querySelector("input"); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, "Ada"); i.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("form button[type=submit]").click(); })()`,
  );
  await waitFor("Run your first app");
  console.log("new app:", await click("New app"));
  await waitFor("Where's your app?");
  console.log("path:", await type("path", appDir));
  console.log("look:", await click("Look", "button[type=submit]"));
  await waitFor("Looks right");
  console.log("looks right:", await click("Looks right"));
  await waitFor("Make it yours");
  console.log("color:", await click("", "[aria-label=Sky]"));
  console.log("icon:", await click("", "[aria-label=Rocket]"));
  console.log("launch:", await click("Launch", "button[type=submit]"));
  await waitFor("It keeps running", 90000);
  console.log("open app:", await click("Open app"));
  await waitFor("Up for", 30000);

  // Settings → Running → Docker (the app runs, so it asks first)
  console.log(
    "context menu:",
    await evaluate(
      `(() => { const a = [...document.querySelectorAll("aside a")].find(a => a.textContent.includes("hello-app")); a.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 80, clientY: 160 })); return "ok"; })()`,
    ),
  );
  await sleep(500);
  console.log("settings…:", await click("Settings…", "[role=menuitem]"));
  await waitFor("Name, color and icon.");
  console.log("running:", await click("Running", "nav[aria-label='App settings sections'] button"));
  step("running (native)", await waitFor("Runs on"));
  await sleep(500);
  await shot("01-running-native");
  await pick("Runs on", "Docker");
  step("confirm", await waitFor("Run this app in Docker?"));
  await shot("02-switch-confirm");
  console.log("confirm:", await click("Stop and switch"));
  step("docker rows", await waitFor("Memory limit"));
  await pick("CPU limit", "1 core");
  await pick("Memory limit", "512 MB");
  await sleep(800);
  const rows = await evaluate(`document.querySelector("[role=dialog]")?.innerText ?? ""`);
  check("limits saved", rows.includes("1 core") && rows.includes("512 MB"), "");
  await shot("03-running-docker");
  await press("Escape");
  await sleep(600);

  // Start it in Docker
  step("header", await waitFor("Docker"));
  console.log("start:", await click("Start", "main button, header button"));
  const deployed = await waitFor("#2 · Running", 90000);
  check("deployment #2 running", !deployed.startsWith("TIMEOUT"), "");
  if (deployed.startsWith("TIMEOUT")) console.log(daemon.log.split(/\n/).slice(-40).join(" | "));
  await sleep(9000); // a few stats samples
  const overview = await mainText();
  step("overview", overview);
  check("cpu limited hint", overview.includes("Limited to 1 core"), "");
  check("memory against limit", /of 512\.0 MB limit|of 512 MB limit/.test(overview), "");
  check("container processes", overview.includes("In its Docker container"), "");
  await shot("04-overview-docker");

  console.log("console:", await click("Console", "nav a"));
  step("console", await waitFor("listening on", 20000));
  await sleep(800);
  await shot("05-console-docker");
  check("built in docker", (await mainText()).includes("Runs in Docker"), "");

  console.log("deployments:", await click("Deployments", "nav a"));
  await sleep(1500);
  await shot("06-deployments");
} finally {
  const errors = app.log
    .split("\n")
    .filter((l) => /CONSOLE/.test(l) && /error|fail|refused|violat/i.test(l));
  console.log(
    "\n=== renderer errors ===\n" +
      (errors.length ? errors.map((l) => l.slice(0, 300)).join("\n") : "none"),
  );
  ws.close();
  if (process.env.DEMO_DEBUG) {
    const logs = path.join(tmp, "daemon", "logs");
    for (const svc of fs.existsSync(logs) ? fs.readdirSync(logs) : []) {
      for (const f of fs.readdirSync(path.join(logs, svc))) {
        const lines = fs
          .readFileSync(path.join(logs, svc, f), "utf8")
          .trim()
          .split("\n");
        console.log(
          "DEBUGLOG " +
            lines
              .slice(-25)
              .map((l) => JSON.parse(l).text)
              .join("\nDEBUGLOG "),
        );
      }
    }
    try {
      console.log(
        "DEBUGCALLS " +
          fs
            .readFileSync(path.join(tmp, "docker", "calls.log"), "utf8")
            .split(/\n/)
            .filter((l) => / (run|rm|logs|build|stop) |json \.State/.test(l))
            .slice(0, 40)
            .join(" || "),
      );
    } catch {
      // not ready yet, or already gone
    }
    try {
      console.log(
        "DEBUGSTATE " +
          fs.readFileSync(path.join(tmp, "docker", "state.json"), "utf8").replace(/\n/g, " "),
      );
    } catch {
      // not ready yet, or already gone
    }
    console.log(
      "DEBUGDAEMON " +
        daemon.log
          .split(/\n/)
          .filter((l) => /WARN|ERROR|rror/.test(l))
          .slice(-15)
          .join("\nDEBUGDAEMON "),
    );
  }
  // Stop the stand-in "containers" this run started.
  try {
    const state = JSON.parse(fs.readFileSync(path.join(tmp, "docker", "state.json"), "utf8"));
    for (const c of Object.values(state.containers)) {
      if (c.state !== "running") continue;
      if (process.platform === "win32") {
        spawn("taskkill", ["/PID", String(c.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        try {
          process.kill(-c.pid); // a "container" this run started: its whole process group
        } catch {
          // already gone
        }
      }
    }
  } catch {
    // not ready yet, or already gone
  }
  try {
    const sup = await SupervisorClient.connect(supPipe);
    console.log("stopping test supervisor pid", sup.supervisorPid);
    process.kill(sup.supervisorPid);
    sup.close();
  } catch (e) {
    console.log("no test supervisor:", e.message);
  }
  for (const p of procs) if (p.exitCode === null) p.kill();
  await sleep(1500);
  fs.rmSync(tmp, { recursive: true, force: true });
}
