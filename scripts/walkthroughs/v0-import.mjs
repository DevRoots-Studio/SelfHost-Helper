// A computer that had SelfHost Helper v0 (ADR-0017): v0's data.json sits in the app's data folder.
// The owner sets up V1, is offered v0's apps instead of the first-run guide, imports them, and
// finds them with their groups, settings and start commands. Screenshots of each step.
// node scripts/walkthroughs/v0-import.mjs <repo> <shots dir> <fake docker dir>
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [root, shots, fakeDocker] = process.argv.slice(2).map((p) => path.resolve(p));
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
const pipe = pipeFor(`selfhost-v0-${process.pid}`);
const supPipe = pipeFor(`selfhost-v0-${process.pid}-supervisor`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-v0-"));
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
const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH");
const daemon = start(process.execPath, [path.join(root, "apps/daemon/dist/main.js")], {
  SELFHOST_DATA_DIR: path.join(tmp, "daemon"),
  SELFHOST_LISTEN: `pipe:${pipe}`,
  SELFHOST_SUPERVISOR_PIPE: supPipe,
  SELFHOST_NODE_MIRROR: "http://127.0.0.1:9",
  // The stand-in docker.exe, so the Tools section shows Docker as it is on a machine that has it.
  [pathKey]: fakeDocker + path.delimiter + process.env[pathKey],
  FAKE_DOCKER_DIR: path.join(tmp, "docker"),
  FAKE_DOCKER_NODE: process.execPath,
});
for (let i = 0; i < 50 && !daemon.log.includes("listening on"); i++) await sleep(200);

/** One desktop client with its own profile; `localPipe` is its "this computer" engine. */
async function client(name, localPipe, extraArgs = []) {
  const port = await freePort();
  const app = start(
    electron,
    [
      ".",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${path.join(tmp, name)}`,
      ...extraArgs,
    ],
    { SELFHOST_LOCAL_PIPE: localPipe, ELECTRON_ENABLE_LOGGING: "1" },
    path.join(root, "apps/client"),
  );
  let target;
  for (let i = 0; i < 60 && !target; i++) {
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
  const send = (method, params) =>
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
  const c = {
    app,
    ws,
    evaluate,
    text,
    /** Wait until `read()` (the page text by default) contains `needle` (a string or RegExp). */
    async waitFor(needle, ms = 20000, read = text) {
      let s = "";
      for (let t = 0; t < ms; t += 200) {
        s = (await read()) ?? "";
        if (typeof needle === "string" ? s.includes(needle) : needle.test(s)) return s;
        await sleep(200);
      }
      return `TIMEOUT waiting for "${needle}":\n` + s;
    },
    click: (label, sel = "button, a") =>
      evaluate(
        `(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)})); if (!el) return "NO " + ${JSON.stringify(label)}; el.click(); return "ok"; })()`,
      ),
    fill: (selector, value) =>
      evaluate(
        `(() => { const i = document.querySelector(${JSON.stringify(selector)}); if (!i) return "NO INPUT ${selector}"; i.focus(); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event("input", { bubbles: true })); return "ok"; })()`,
      ),
    async shot(file) {
      // Public screenshots: no Windows account name.
      await evaluate(
        `(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { n.nodeValue = n.nodeValue.replace(/([A-Za-z]:[\\\\/]Users[\\\\/])[^\\\\/\\s]+/g, "$1you"); } })()`,
      );
      const m = await send("Page.captureScreenshot", { format: "png" });
      if (m.result?.data)
        fs.writeFileSync(path.join(shots, file + ".png"), Buffer.from(m.result.data, "base64"));
    },
  };
  return c;
}
const check = (name, ok, detail = "") => console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`);

// v0's apps: a Node web server, a Python script with v0's own command, and one whose folder is gone.
const apps = path.join(tmp, "apps");
const web = path.join(apps, "blog");
fs.mkdirSync(web, { recursive: true });
fs.writeFileSync(
  path.join(web, "package.json"),
  JSON.stringify({ name: "blog", version: "1.0.0", scripts: { start: "node server.js" } }),
);
fs.writeFileSync(
  path.join(web, "server.js"),
  `require("http").createServer((q, s) => s.end("blog from v0 says " + process.env.GREETING)).listen(process.env.PORT, () => console.log("listening on " + process.env.PORT));\n`,
);
const bot = path.join(apps, "bot");
fs.mkdirSync(bot, { recursive: true });
fs.writeFileSync(path.join(bot, "bot.py"), "import time\nprint('bot up')\ntime.sleep(3600)\n");
const profile = path.join(tmp, "client");
fs.mkdirSync(profile, { recursive: true });
const table = (rows) => JSON.stringify(rows, null, 4);
fs.writeFileSync(
  path.join(profile, "data.json"),
  JSON.stringify(
    {
      categories: table({
        1: { id: 1, name: "Websites", order: 0, uuid: "c-1" },
        2: { id: 2, name: "Bots", order: 1, uuid: "c-2" },
      }),
      projects: table({
        1: {
          id: 1,
          uuid: "p-blog",
          name: "Blog",
          path: web,
          script: "npm start",
          autoStart: true,
          env: { GREETING: "hello", API_KEY: "shh" },
          description: "My blog, from v0.",
          categoryId: 1,
          order: 0,
          type: "node",
          tunnelMode: "quick",
          autoStartTunnel: false,
        },
        2: {
          id: 2,
          uuid: "p-bot",
          name: "Discord bot",
          path: bot,
          script: "python bot.py",
          autoStart: false,
          env: '{"TOKEN_FILE":"token.txt"}',
          categoryId: 2,
          order: 1,
          type: "python",
          // Encrypted with another computer's key: V1 says it couldn't read it.
          tunnelMode: "token",
          encryptedTunnelToken: "dGhpcyBpc24ndCBhIHJlYWwgY2lwaGVydGV4dA==",
        },
        3: { id: 3, uuid: "p-gone", name: "Old site", path: path.join(apps, "gone"), order: 2 },
      }),
    },
    null,
    4,
  ),
);

let a;
try {
  a = await client("client", pipe);
  await a.waitFor("Become the owner");
  console.log("name:", await a.fill("input", "Ada"));
  console.log(
    "own:",
    await a.evaluate(`document.querySelector("form button[type=submit]").click()`),
  );
  const offer = await a.waitFor("Bring over your apps from v0");
  check(
    "v0's apps are offered instead of the first-run guide",
    !offer.startsWith("TIMEOUT") &&
      (await a.evaluate(`document.getElementById("first-run-title") === null`)),
    offer.slice(0, 300),
  );
  check(
    "it lists v0's three apps",
    ["Blog", "Discord bot", "Old site"].every((n) => offer.includes(n)),
  );
  await sleep(600);
  await a.shot("01-v0-offer");

  console.log("import:", await a.click("Import 3 apps"));
  const done = await a.waitFor(/Done/, 60000);
  await sleep(500);
  await a.shot("02-v0-imported");
  check(
    "the gone folder is reported, and the rest carry on",
    /Couldn.t read its folder/.test(done),
    done.slice(0, 600),
  );
  check(
    "the bot runs v0's own command",
    /Runs v0.s command \(python bot\.py\) as a background program/.test(done),
  );
  check("the unreadable tunnel token is mentioned", /tunnel token couldn.t be read/.test(done));
  console.log("done:", await a.click("Done"));
  const home = await a.waitFor("Websites");
  check(
    "v0's groups are in the sidebar",
    home.includes("Websites") && home.includes("Bots"),
    home.slice(0, 400),
  );
  check("the first-run guide stays closed", !/Pick an example/.test(home));

  const state = JSON.parse(fs.readFileSync(path.join(profile, "v0-import.json"), "utf8"));
  check(
    "what became what is remembered",
    !!state.imported["p-blog"] && !!state.imported["p-bot"] && !state.imported["p-gone"],
  );
  check("v0's data is backed up", fs.existsSync(path.join(profile, "data.v0-backup.json")));

  // The blog started, as it did with v0, with its settings.
  console.log("open blog:", await a.click("Blog", "aside a"));
  const overview = await a.waitFor("Up for", 90000);
  check(
    "the blog runs, as it started with v0",
    overview.includes("Up for"),
    overview.slice(0, 300),
  );
  const port = overview.match(/127\.0\.0\.1:(\d+)/)?.[1];
  let body = "";
  for (let i = 0; i < 30 && !body.includes("hello"); i++) {
    try {
      body = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    } catch {
      await sleep(500);
    }
  }
  check("it has v0's settings", body === "blog from v0 says hello", body);
  check("v0's notes are on the overview", overview.includes("My blog, from v0."));
  await a.shot("03-v0-blog");

  // Settings → About offers it again, with nothing left to import.
  console.log("settings:", await a.click("Settings", "aside button"));
  await a.waitFor("Color scheme");
  console.log("about:", await a.click("About", "nav[aria-label='Settings sections'] button"));
  const about = await a.waitFor("Apps from v0");
  check(
    "Settings has the v0 import",
    /Apps from v0[\s\S]*1 app from SelfHost Helper v0 can be brought/.test(about),
    about.slice(0, 500),
  );
  await sleep(400);
  await a.shot("04-v0-settings");
} finally {
  if (a) {
    const errors = a.app.log
      .split("\n")
      .filter((l) => /CONSOLE/.test(l) && /error|fail|refused|violat/i.test(l));
    console.log(
      "renderer errors:",
      errors.length ? errors.map((l) => l.slice(0, 200)).join("\n") : "none",
    );
    a.ws.close();
  }
  try {
    const sup = await SupervisorClient.connect(supPipe);
    process.kill(sup.supervisorPid);
    sup.close();
  } catch {
    // not ready yet, or already gone
  }
  for (const p of procs) if (p.exitCode === null) p.kill();
  await sleep(1500);
  fs.rmSync(tmp, { recursive: true, force: true });
}
