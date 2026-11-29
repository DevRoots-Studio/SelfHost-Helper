// Two desktop clients against one daemon: A owns it, turns on remote access and invites; B has no
// engine of its own and joins with the link over pinned HTTPS. Screenshots of each step.
// node scripts/walkthroughs/join.mjs <repo> <shots dir> <fake docker dir>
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
const pipe = pipeFor(`selfhost-join-${process.pid}`);
const supPipe = pipeFor(`selfhost-join-${process.pid}-supervisor`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "selfhost-join-"));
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
const step = (title, s) => console.log(`\n=== ${title} ===\n${String(s).trim().slice(0, 600)}`);

let a;
let b;
try {
  a = await client("client-a", pipe);
  await a.waitFor("Become the owner");
  console.log("name:", await a.fill("input", "Ada"));
  console.log(
    "own:",
    await a.evaluate(`document.querySelector("form button[type=submit]").click()`),
  );
  step("home", await a.waitFor("Run your first app"));

  // Settings → Tools
  console.log("settings:", await a.click("Settings", "aside button"));
  await a.waitFor("Color scheme");
  console.log("tools:", await a.click("Tools", "nav[aria-label='Settings sections'] button"));
  step("tools", await a.waitFor("What works here"));
  await sleep(1500);
  const tools = await a.text();
  check("tools lists Docker as ready", /Docker apps\s+Ready/.test(tools), "");
  await a.shot("01-tools");

  // Settings → Remote access: listen on 127.0.0.1 and a free port, then turn it on.
  const port = await freePort();
  console.log(
    "remote access:",
    await a.click("Remote access", "nav[aria-label='Settings sections'] button"),
  );
  step("remote (off)", await a.waitFor("Only this computer can use the workspace"));
  console.log("host:", await a.fill("input[aria-label='Listen on']", "127.0.0.1"));
  console.log("port:", await a.fill("input[aria-label='Port']", String(port)));
  console.log("save:", await a.click("Save", "button[type=submit]"));
  await sleep(1200);
  console.log(
    "switch on:",
    await a.click(
      "",
      "button[aria-label='Remote access'], [role=switch][aria-label='Remote access']",
    ),
  );
  const on = await a.waitFor("Listening on");
  check("remote access listening", on.includes(`127.0.0.1:${port}`), "");
  await sleep(500);
  await a.shot("02-remote-access");

  // Members → invite → link
  console.log("invite someone:", await a.click("Invite someone"));
  await a.waitFor("Address they connect to");
  if (process.env.NO_ROLE)
    console.log(
      "untick role:",
      await a.evaluate(
        `(() => { const c = document.querySelector("[data-setting=invite] [role=checkbox][data-checked]"); if (!c) return "none ticked"; c.click(); return "ok"; })()`,
      ),
    );
  console.log("create:", await a.click("Create invite"));
  await a.waitFor("selfhost://join");
  const link = await a.evaluate(
    `[...document.querySelectorAll("code")].map(c => c.textContent).find(t => t.startsWith("selfhost://join")) ?? ""`,
  );
  check("invite link", link.startsWith("selfhost://join?code="), link.slice(0, 40));
  await sleep(300);
  await a.shot("03-invite-link");

  // Pending invites: listed, and one revoked.
  const pendingRows = () => a.evaluate(`document.querySelectorAll("[data-invite]").length`);
  const waitRows = async (n, ms = 15000) => {
    let rows = -1;
    for (let t = 0; t < ms && rows !== n; t += 250) {
      rows = await pendingRows();
      if (rows !== n) await sleep(250);
    }
    return rows;
  };
  check("the new invite is listed as pending", (await waitRows(1)) === 1);
  const pendingText = await a.evaluate(
    `document.querySelector("[data-setting=pending-invites]")?.innerText ?? ""`,
  );
  check(
    "it says who made it and when it expires",
    /Made by you/.test(pendingText) && /expires/.test(pendingText),
    pendingText,
  );
  console.log("create another:", await a.click("Create another invite"));
  let link2 = link;
  for (let i = 0; i < 40 && link2 === link; i++) {
    await sleep(250);
    link2 = await a.evaluate(
      `[...document.querySelectorAll("code")].map(c => c.textContent).find(t => t.startsWith("selfhost://join")) ?? ""`,
    );
  }
  check("a second invite", link2 !== link && (await waitRows(2)) === 2);
  // Newest first: the first row is the second invite.
  console.log(
    "revoke:",
    await a.click("Revoke", "[data-invite] button[aria-label='Revoke this invite']"),
  );
  step("confirm revoke", await a.waitFor("Revoke this invite?"));
  await a.shot("03b-revoke-invite");
  console.log("confirm:", await a.click("Revoke", "[role=alertdialog] button"));
  check("the revoked invite is gone from the list", (await waitRows(1)) === 1);
  const stillShown = await a.evaluate(
    `[...document.querySelectorAll("code")].some(c => c.textContent === ${JSON.stringify(link2)})`,
  );
  check("its link is no longer shown to copy", stillShown === false);
  await a.evaluate(
    `document.querySelector("[data-setting=pending-invites]")?.scrollIntoView({ block: "center" })`,
  );
  await sleep(300);
  await a.shot("03c-pending-invites");
  // A keeps Members open: when B joins, it must update by itself (events, not a reload).

  // Client B: no engine of its own; joins with the link.
  // B opens from the clicked link, as the OS starts it on Windows and Linux.
  b = await client("client-b", pipeFor(`selfhost-join-${process.pid}-nobody`), [link]);
  step("b welcome", await b.waitFor("Join a workspace"));
  const linkValue = () =>
    b.evaluate(`document.querySelector("input[placeholder^='selfhost://join']")?.value ?? ""`);
  let prefilled = "";
  for (let i = 0; i < 25 && prefilled !== link; i++) {
    prefilled = await linkValue();
    await sleep(200);
  }
  check("opened from the link: form filled in", prefilled === link, prefilled);
  await b.shot("04a-join-from-link");
  // A second click while B runs: the OS starts another instance, which hands the link over.
  console.log("clear:", await b.fill("input[placeholder^='selfhost://join']", ""));
  const again = start(
    electron,
    [".", `--user-data-dir=${path.join(tmp, "client-b")}`, link.replace("join?", "join/?")],
    { ELECTRON_ENABLE_LOGGING: "1" },
    path.join(root, "apps/client"),
  );
  let handedOver = "";
  for (let i = 0; i < 40 && handedOver !== link; i++) {
    handedOver = await linkValue();
    await sleep(250);
  }
  check("a second click reaches the running app", handedOver === link, handedOver);
  check(
    "the second instance quits",
    await Promise.race([
      new Promise((r) => again.once("exit", () => r(true))),
      sleep(10000).then(() => again.exitCode !== null),
    ]),
  );
  // The revoked link no longer works.
  console.log("revoked link:", await b.fill("input[placeholder^='selfhost://join']", link2));
  console.log("name:", await b.fill("input[placeholder='e.g. Sam']", "Grace"));
  await sleep(300);
  console.log("join (revoked):", await b.click("Join workspace", "button[type=submit]"));
  const refused = await b.waitFor(/invite|code|expired|no longer/i, 15000, () =>
    b.evaluate(`document.querySelector("[role=alert]")?.innerText ?? ""`),
  );
  step("revoked link", refused);
  check("a revoked link is refused", !refused.startsWith("TIMEOUT"), refused);
  await b.shot("04b-revoked-link");
  // And pasting works as before.
  console.log("link:", await b.fill("input[placeholder^='selfhost://join']", link));
  console.log("name:", await b.fill("input[placeholder='e.g. Sam']", "Grace"));
  await sleep(400);
  const ready = await b.text();
  check("link understood", ready.includes(`Connects to 127.0.0.1:${port}`), "");
  await b.shot("04-join-form");
  console.log("join:", await b.click("Join workspace", "button[type=submit]"));
  const joinedAt = Date.now();
  // On A, still open: the member list doesn't poll at all, and invites only every 30 s while
  // events flow. So this is the event arriving.
  const liveMembers = await a.waitFor(
    /Grace[\s\S]*No pending invites|No pending invites[\s\S]*Grace/,
    5000,
    () => a.evaluate(`document.querySelector("[role=dialog]")?.innerText ?? ""`),
  );
  check(
    "A's open Members page shows Grace and no pending invite within 5 s",
    !liveMembers.startsWith("TIMEOUT"),
    `${Date.now() - joinedAt} ms`,
  );
  await a.evaluate(
    `document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`,
  );
  const home = await b.waitFor(process.env.NO_ROLE ? "You don't have a role yet" : "Home", 30000);
  check("joined and opened the workspace", !home.startsWith("TIMEOUT"), "");
  await sleep(1500);
  await b.shot(process.env.NO_ROLE ? "05-joined-no-role" : "05-joined");

  // Named after the workspace (the engine's computer), not the address it was reached at.
  const switcher = () =>
    b.evaluate(
      `document.querySelector("aside [aria-haspopup=menu]")?.textContent.trim() ?? "NO SWITCHER"`,
    );
  const engineName = os.hostname().replace(/\.local$/i, ""); // as the app shows it
  let label = "";
  for (let i = 0; i < 40 && label !== engineName; i++) {
    label = await switcher();
    if (label !== engineName) await sleep(250);
  }
  check("the joined workspace has the engine's name", label === engineName, label);

  // Renamed on B: kept, also after B restarts.
  const openMenu = () =>
    b.evaluate(
      `(() => { const t = document.querySelector("aside [aria-haspopup=menu]"); if (!t) return "NO TRIGGER"; for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) t.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerType: "mouse" })); return "ok"; })()`,
    );
  console.log("menu:", await openMenu());
  await b.waitFor("Rename this workspace");
  console.log("rename:", await b.click("Rename this workspace", "[role=menuitem]"));
  step("rename dialog", await b.waitFor("Only on this device"));
  console.log("new name:", await b.fill("[role=dialog] input", "Sam's server"));
  await sleep(200);
  await b.shot("05b-rename");
  console.log("save:", await b.click("Save", "[role=dialog] button[type=submit]"));
  for (let i = 0; i < 40 && label !== "Sam's server"; i++) {
    label = await switcher();
    if (label !== "Sam's server") await sleep(250);
  }
  check("renamed", label === "Sam's server", label);
  await sleep(400);
  await b.shot("05c-renamed");

  const bErrors = b.app.log;
  b.ws.close();
  const bExit = new Promise((r) => b.app.once("exit", r));
  b.app.kill();
  await bExit;
  b = await client("client-b", pipeFor(`selfhost-join-${process.pid}-nobody`));
  b.app.log = bErrors + b.app.log;
  label = "";
  for (let i = 0; i < 60 && label !== "Sam's server"; i++) {
    label = await switcher();
    if (label !== "Sam's server") await sleep(250);
  }
  check("the name stays after a restart", label === "Sam's server", label);

  // Back on A: Grace is a member now.
  console.log("a settings:", await a.click("Settings", "aside button"));
  await sleep(600);
  console.log("members:", await a.click("Members", "nav[aria-label='Settings sections'] button"));
  const members = await a.waitFor("Grace");
  check("owner sees the new member", members.includes("Grace"), "");
  const emptied = await a.waitFor("No pending invites", 20000);
  check(
    "the used invite leaves the pending list",
    !emptied.startsWith("TIMEOUT"),
    emptied.slice(-400),
  );
  await sleep(600);
  await a.shot("06-members");
} finally {
  for (const c of [a, b]) {
    if (!c) continue;
    const errors = c.app.log
      .split("\n")
      .filter((l) => /CONSOLE/.test(l) && /error|fail|refused|violat/i.test(l));
    console.log(
      "renderer errors:",
      errors.length ? errors.map((l) => l.slice(0, 200)).join("\n") : "none",
    );
    c.ws.close();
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
