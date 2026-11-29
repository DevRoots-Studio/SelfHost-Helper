// A stand-in for the `docker` CLI, for demos on a machine without Docker. It understands the
// commands SelfHost Helper's Docker driver sends. "Containers" are local processes started from
// the Dockerfile's CMD in the build context, so ports, health checks and logs behave for real.
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const stateDir = process.env.FAKE_DOCKER_DIR ?? path.join(here, "state");
fs.mkdirSync(stateDir, { recursive: true });
const stateFile = path.join(stateDir, "state.json");
const load = () => {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return { images: {}, containers: {} };
  }
};
const save = (s) => fs.writeFileSync(stateFile, JSON.stringify(s, null, 2));
const args = process.argv.slice(2);
const out = (s) => process.stdout.write(s + "\n");
const fail = (s, code = 1) => {
  process.stderr.write(s + "\n");
  process.exit(code);
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const refresh = (s) => {
  for (const c of Object.values(s.containers)) {
    if (c.state === "running" && !alive(c.pid)) {
      c.state = "exited";
      c.exitCode = c.exitCode ?? 1;
    }
  }
  return s;
};
const find = (s, ref) =>
  Object.values(s.containers).find((c) => c.name === ref || c.id.startsWith(ref));
const ago = (ms) => {
  const m = Math.round(ms / 60000);
  return m < 1 ? "Less than a second" : m === 1 ? "About a minute" : `${m} minutes`;
};

const cmd = args[0];
if (cmd !== "__watch") {
  const started = Date.now();
  const line = (what) =>
    fs.appendFileSync(
      path.join(stateDir, "calls.log"),
      `${new Date().toISOString()} ${what} ${args.join(" ").slice(0, 120)}\n`,
    );
  line("start");
  process.on("exit", (code) => line(`end(${code}, ${Date.now() - started}ms)`));
}
if (cmd === "__watch") {
  const [, log, cwd, command] = args;
  const app = spawn(JSON.parse(command).join(" "), { cwd, shell: true, windowsHide: true });
  const write = (d) => fs.appendFileSync(log, d);
  app.stdout.on("data", write);
  app.stderr.on("data", write);
  app.on("exit", (code) => process.exit(code ?? 1));
} else if (cmd === "--version") {
  out("Docker version 27.3.1, build ce12230");
} else if (cmd === "info" || cmd === "version") {
  out("27.3.1");
} else if (cmd === "build") {
  const file = args[args.indexOf("--file") + 1];
  const tag = args[args.indexOf("--tag") + 1];
  const context = args.at(-1);
  const dockerfile = fs.readFileSync(file, "utf8");
  const cmdLine = [...dockerfile.matchAll(/^CMD (.+)$/gm)].at(-1)?.[1];
  const steps = dockerfile.split("\n").filter((l) => /^[A-Z]+ /.test(l));
  steps.forEach((l, i) => out(`#${i + 1} [${i + 1}/${steps.length}] ${l}`));
  out(`#${steps.length + 1} naming to docker.io/${tag} done`);
  const s = load();
  s.images[tag] = { context, cmd: cmdLine ? JSON.parse(cmdLine) : ["npm", "start"] };
  save(s);
} else if (cmd === "rm" || cmd === "stop" || cmd === "kill") {
  const s = refresh(load());
  const c = find(s, args.at(-1));
  if (!c) fail(`Error response from daemon: No such container: ${args.at(-1)}`);
  if (c.state === "running") {
    try {
      execFileSync("taskkill", ["/PID", String(c.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // not ready yet, or already gone
    }
  }
  c.state = "exited";
  c.exitCode = 0;
  if (cmd === "rm") delete s.containers[c.id];
  save(s);
  out(c.name);
} else if (cmd === "run") {
  const s = refresh(load());
  const value = (flag) => args[args.indexOf(flag) + 1];
  const name = value("--name");
  const labels = {};
  const env = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--label") {
      const [k, ...v] = args[i + 1].split("=");
      labels[k] = v.join("=");
    }
    if (args[i] === "--env") env[args[i + 1]] = process.env[args[i + 1]] ?? "";
  }
  const image = s.images[args.at(-1)];
  if (!image) fail(`Unable to find image '${args.at(-1)}' locally`, 125);
  const memory = args.find((a) => a.startsWith("--memory="))?.slice(9);
  const cpus = args.find((a) => a.startsWith("--cpus="))?.slice(7);
  const id = Array.from(
    { length: 64 },
    () => "0123456789abcdef"[Math.floor(Math.random() * 16)],
  ).join("");
  const log = path.join(stateDir, `${id}.log`);
  fs.writeFileSync(log, "");
  // A detached watcher runs the app with pipes and writes its output: redirecting a detached
  // process's output straight to a file stays empty on Windows.
  const child = spawn(
    process.execPath,
    [fileURLToPath(import.meta.url), "__watch", log, image.context, JSON.stringify(image.cmd)],
    { env: { ...process.env, ...env }, detached: true, stdio: "ignore", windowsHide: true },
  );
  child.unref();
  s.containers[id] = {
    id,
    name,
    labels,
    pid: child.pid,
    state: "running",
    startedAt: new Date().toISOString(),
    memory: memory ? Number(memory) : null,
    cpus: cpus ? Number(cpus) : null,
    log,
  };
  save(s);
  out(id);
} else if (cmd === "ps") {
  const s = refresh(load());
  const filter = args[args.indexOf("--filter") + 1]?.replace(/^label=/, "");
  const [fk, fv] = filter ? filter.split("=") : [];
  const format = args[args.indexOf("--format") + 1];
  for (const c of Object.values(s.containers)) {
    if (fk && c.labels[fk] !== fv) continue;
    const status =
      c.state === "running"
        ? `Up ${ago(Date.now() - Date.parse(c.startedAt))}`
        : `Exited (${c.exitCode}) 1 minute ago`;
    out(
      format
        .replaceAll("{{.ID}}", c.id.slice(0, 12))
        .replace(/\{\{\.Label "([^"]+)"\}\}/g, (_, k) => c.labels[k] ?? "")
        .replaceAll("{{.State}}", c.state)
        .replaceAll("{{.Status}}", status),
    );
  }
} else if (cmd === "inspect") {
  const s = refresh(load());
  const format = args[args.indexOf("--format") + 1];
  for (const ref of args.slice(args.indexOf("--format") + 2)) {
    const c = find(s, ref);
    if (!c) fail(`Error: No such object: ${ref}`);
    if (format === "{{json .State}}") {
      out(JSON.stringify({ Status: c.state, ExitCode: c.exitCode ?? 0, StartedAt: c.startedAt }));
    } else {
      out(
        format
          .replaceAll("{{.Id}}", c.id)
          .replaceAll("{{.State.StartedAt}}", c.startedAt)
          .replaceAll("{{.RestartCount}}", "0")
          .replaceAll("{{.HostConfig.Memory}}", String(c.memory ?? 0))
          .replaceAll("{{.HostConfig.NanoCpus}}", String((c.cpus ?? 0) * 1e9)),
      );
    }
  }
} else if (cmd === "stats") {
  const s = refresh(load());
  const refs = args.slice(args.indexOf("{{json .}}") + 1);
  for (const ref of refs) {
    const c = find(s, ref);
    if (!c || c.state !== "running") continue;
    // Plausible numbers within the container's limits.
    const t = Date.now() / 1000;
    const cap = c.cpus ? c.cpus * 100 : 400;
    const cpu = Math.min(cap, 6 + 4 * Math.sin(t / 7) + Math.random() * 3);
    const limit = c.memory ?? 16 * 1024 ** 3;
    const mem = 58 * 1024 ** 2 + 6 * 1024 ** 2 * Math.sin(t / 11) + Math.random() * 2 * 1024 ** 2;
    out(
      JSON.stringify({
        ID: c.id.slice(0, 12),
        Name: c.name,
        CPUPerc: `${cpu.toFixed(2)}%`,
        MemUsage: `${(mem / 1024 ** 2).toFixed(1)}MiB / ${(limit / 1024 ** 2).toFixed(0)}MiB`,
        PIDs: "11",
      }),
    );
  }
} else if (cmd === "logs") {
  const s = load();
  const c = find(s, args.at(-1));
  if (!c) fail(`Error: No such container: ${args.at(-1)}`);
  const stamp = (line) => `${new Date().toISOString()} ${line}`;
  let offset = 0;
  const pump = () => {
    const data = fs.readFileSync(c.log, "utf8");
    const chunk = data.slice(offset);
    const lastNewline = chunk.lastIndexOf("\n");
    if (lastNewline < 0) return;
    for (const line of chunk.slice(0, lastNewline).split(/\r?\n/)) out(stamp(line));
    offset += lastNewline + 1;
  };
  pump();
  if (args.includes("--follow")) {
    const timer = setInterval(() => {
      pump();
      const now = refresh(load()).containers[c.id];
      if (!now || now.state !== "running") {
        clearInterval(timer);
        process.exit(0);
      }
    }, 500);
  }
} else if (cmd === "image") {
  // rm / prune: nothing to clean up here.
} else {
  fail(`fake docker: unsupported command ${args.join(" ")}`);
}
