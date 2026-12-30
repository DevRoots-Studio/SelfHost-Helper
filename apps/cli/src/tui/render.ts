/** Pure ANSI framebuffer renderer for `selfhost ui`. */
import {
  colorStatus,
  formatBytes,
  formatDuration,
  formatRelativeTime,
  formatTimestamp,
  sparkline,
  stripAnsi,
  type Style,
} from "../core/format.js";
import { selectedProject, TUI_TABS, type TuiState } from "./state.js";

/** Truncate a string containing ANSI escapes to at most `maxCols` visible columns. */
export function fitLine(text: string, maxCols: number): string {
  if (maxCols <= 0) return "";
  let visible = 0;
  let out = "";
  let i = 0;
  let truncated = false;

  while (i < text.length) {
    if (text[i] === "\x1b" && text[i + 1] === "[") {
      let end = i + 2;
      while (end < text.length && text[end] !== "m") end++;
      out += text.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    if (visible >= maxCols) {
      truncated = true;
      break;
    }
    out += text[i];
    visible++;
    i++;
  }

  if (truncated) {
    if (maxCols >= 2) out = out.slice(0, -1) + "…";
    return `${out}\x1b[0m`;
  }
  const pad = maxCols - visible;
  return pad > 0 ? `${out}\x1b[0m${" ".repeat(pad)}` : `${out}\x1b[0m`;
}

function statusDot(status: string, style: Style): string {
  switch (status) {
    case "running":
      return style.green("●");
    case "starting":
    case "degraded":
    case "stopping":
      return style.yellow("◐");
    case "crashed":
    case "failed":
      return style.red("✕");
    default:
      return style.dim("○");
  }
}

function renderSidebar(state: TuiState, width: number, height: number, style: Style): string[] {
  const lines: string[] = [];
  lines.push(style.bold(` Apps (${state.projects.length})`));
  lines.push(style.dim("─".repeat(Math.max(1, width))));

  if (state.projects.length === 0) {
    lines.push(style.dim(" No apps yet."));
    lines.push(style.dim(" Run: selfhost apps add"));
  } else {
    const catNames = new Map(state.categories.map((c) => [c.id, c.name]));
    const maxItems = Math.max(1, height - 2);
    const start = state.selectedIndex >= maxItems ? state.selectedIndex - maxItems + 1 : 0;
    const slice = state.projects.slice(start, start + maxItems);

    for (let idx = 0; idx < slice.length; idx++) {
      const realIdx = start + idx;
      const project = slice[idx]!;
      const svc = project.services[0];
      const active = realIdx === state.selectedIndex;
      const dot = statusDot(svc?.status ?? "stopped", style);
      const port = svc?.port ? style.dim(` :${svc.port}`) : "";
      const group = project.categoryId ? catNames.get(project.categoryId) : undefined;
      const suffix = port || (group ? style.dim(` [${group}]`) : "");
      const prefix = active ? style.cyan("▸ ") : "  ";
      const name = active ? style.bold(style.cyan(project.name)) : project.name;
      lines.push(`${prefix}${dot} ${name}${suffix}`);
    }
  }

  while (lines.length < height) lines.push("");
  return lines.slice(0, height).map((l) => fitLine(l, width));
}

function renderOverviewTab(state: TuiState, width: number, style: Style): string[] {
  const sel = selectedProject(state);
  if (!sel) {
    return [
      "",
      style.dim("  Select an app on the left, or add one with:"),
      `  ${style.cyan("selfhost apps add <path>")}`,
    ];
  }
  const { project, service } = sel;
  const detail = state.detail?.serviceId === service.id ? state.detail : null;
  const lines: string[] = [];

  lines.push(
    `  ${style.bold(project.name)}  ${colorStatus(service.status, style)}  ${style.dim(`[${service.driver}]`)}`,
  );
  if (project.description) {
    lines.push(`  ${style.dim(project.description)}`);
  }
  lines.push("");

  const url = service.url ?? (service.port ? `port ${service.port}` : "no port");
  lines.push(
    `  ${style.dim("Address:")}  ${url}    ${style.dim("Restart:")} ${service.restartPolicy}    ${style.dim("Auto-start:")} ${service.autoStart ? "yes" : "no"}`,
  );
  lines.push(`  ${style.dim("Source:")}   ${service.source.path}`);
  if (service.plan) {
    const rt = service.plan.runtime
      ? `${service.plan.runtime.name} ${service.plan.runtime.version}`
      : service.plan.detector;
    const startCmd = service.plan.start
      ? [service.plan.start.command, ...service.plan.start.args].join(" ")
      : service.plan.staticOutput
        ? `static (${service.plan.staticOutput})`
        : service.plan.image
          ? `image ${service.plan.image.name}`
          : "—";
    lines.push(`  ${style.dim("Runtime:")}  ${rt}    ${style.dim("Start:")} ${startCmd}`);
  }

  lines.push("");
  lines.push(style.bold("  Live Metrics"));
  const s = detail?.stats;
  if (s) {
    const cpu = s.cpu !== null ? `${s.cpu.toFixed(1)}%` : "—";
    const mem = s.memory !== null ? formatBytes(s.memory) : "—";
    const up = s.running && s.startedAt ? formatDuration(Date.now() - s.startedAt) : "stopped";
    lines.push(
      `  ${style.dim("CPU:")} ${cpu}   ${style.dim("RAM:")} ${mem}   ${style.dim("PID:")} ${s.pid ?? "—"}   ${style.dim("Procs:")} ${s.processes}   ${style.dim("Uptime:")} ${up}   ${style.dim("Restarts:")} ${s.restarts}`,
    );
    if (s.history.length > 1) {
      const sparkW = Math.max(10, Math.min(36, width - 22));
      lines.push(
        `  ${style.dim("CPU trend:")} ${style.cyan(
          sparkline(
            s.history.map((h) => h.cpu),
            sparkW,
          ),
        )}`,
      );
      lines.push(
        `  ${style.dim("RAM trend:")} ${style.blue(
          sparkline(
            s.history.map((h) => h.memory),
            sparkW,
          ),
        )}`,
      );
    }
  } else {
    lines.push(style.dim("  Waiting for metrics..."));
  }

  lines.push("");
  lines.push(style.bold("  Recent Deployments"));
  const deps = detail?.deployments ?? (service.latestDeployment ? [service.latestDeployment] : []);
  if (deps.length === 0) {
    lines.push(style.dim("  No deployments yet. Press 'd' to deploy."));
  } else {
    for (const d of deps.slice(0, 6)) {
      const when = formatRelativeTime(d.createdAt);
      const err = d.error ? ` — ${style.red(d.error)}` : "";
      lines.push(
        `  #${String(d.number).padEnd(3)} ${colorStatus(d.state, style)}  ${style.dim(d.trigger.padEnd(9))} ${style.dim(when)}${err}`,
      );
    }
  }
  return lines;
}

function renderLogsTab(state: TuiState, height: number, style: Style): string[] {
  const sel = selectedProject(state);
  if (!sel) return [style.dim("  No app selected.")];
  const detail = state.detail?.serviceId === sel.service.id ? state.detail : null;
  const allLogs = detail?.logs ?? [];
  const header = `  ${style.bold(sel.project.name)} Logs ${style.dim(`(${allLogs.length} lines${state.logScrollOffset > 0 ? `, scrolled +${state.logScrollOffset}` : ", following"})`)}  ${style.dim("[PgUp/PgDn scroll · G bottom]")}`;
  if (allLogs.length === 0) {
    return [header, "", style.dim("  No log output yet.")];
  }
  const bodyHeight = Math.max(1, height - 2);
  const end = Math.max(0, allLogs.length - state.logScrollOffset);
  const start = Math.max(0, end - bodyHeight);
  const visible = allLogs.slice(start, end);
  const lines = [header, style.dim("  " + "─".repeat(40))];
  for (const l of visible) {
    const ts = style.dim(formatTimestamp(l.ts).slice(11));
    const text =
      l.stream === "stderr"
        ? style.red(l.text)
        : l.stream === "system"
          ? style.cyan(l.text)
          : l.text;
    lines.push(`  ${ts} ${text}`);
  }
  return lines;
}

function renderEnvTab(state: TuiState, style: Style): string[] {
  const sel = selectedProject(state);
  if (!sel) return [style.dim("  No app selected.")];
  const detail = state.detail?.serviceId === sel.service.id ? state.detail : null;
  const lines = [
    `  ${style.bold(sel.project.name)} Environment Variables  ${style.dim("[v: toggle secrets]")}`,
    "",
  ];
  if (!detail?.env) {
    lines.push(style.dim("  Loading environment variables..."));
    return lines;
  }
  if (detail.env.length === 0) {
    lines.push(style.dim("  No variables set. Add with: selfhost env set <app> KEY=VALUE"));
    return lines;
  }
  const keyW = Math.min(28, Math.max(...detail.env.map((v) => v.key.length), 6));
  for (const v of detail.env) {
    const badge = v.secret ? style.yellow("[secret]") : style.dim("[plain] ");
    const val = v.secret
      ? state.revealSecrets
        ? (v.value ?? style.dim("<hidden>"))
        : style.dim("••••••••")
      : (v.value ?? "");
    lines.push(`  ${v.key.padEnd(keyW)}  ${badge}  ${val}`);
  }
  return lines;
}

function renderGitTab(state: TuiState, style: Style): string[] {
  const sel = selectedProject(state);
  if (!sel) return [style.dim("  No app selected.")];
  const detail = state.detail?.serviceId === sel.service.id ? state.detail : null;
  const g = detail?.gitStatus;
  const lines = [`  ${style.bold(sel.project.name)} Git  ${style.dim("[f: fetch · p: pull]")}`, ""];
  if (!g) {
    lines.push(style.dim("  Loading Git status..."));
    return lines;
  }
  if (!g.available) {
    lines.push(style.yellow("  Git is not installed on the daemon's computer."));
    return lines;
  }
  if (!g.repo) {
    lines.push(style.dim("  Not a Git repository. Initialize with: selfhost git init <app>"));
    return lines;
  }
  const sync = g.upstream ? `${g.upstream} (+${g.ahead} / -${g.behind})` : "no upstream";
  lines.push(
    `  ${style.dim("Branch:")}   ${style.bold(g.branch ?? g.head ?? "HEAD")}   ${style.dim("Upstream:")} ${sync}`,
  );
  if (g.operation) lines.push(`  ${style.yellow(`Operation in progress: ${g.operation}`)}`);
  lines.push("");

  lines.push(style.bold(`  Changes (${g.files.length})`));
  if (g.files.length === 0) {
    lines.push(`  ${style.green("Working tree clean.")}`);
  } else {
    for (const f of g.files.slice(0, 10)) {
      const tag = f.conflicted
        ? style.red("CONFLICT")
        : [
            f.staged ? style.green(`S:${f.staged}`) : "",
            f.unstaged ? style.yellow(`U:${f.unstaged}`) : "",
          ]
            .filter(Boolean)
            .join(" ");
      lines.push(`  ${tag.padEnd(16)} ${f.path}`);
    }
  }

  const commits = detail?.gitLog ?? [];
  if (commits.length > 0) {
    lines.push("");
    lines.push(style.bold("  Recent Commits"));
    for (const c of commits.slice(0, 6)) {
      lines.push(
        `  ${style.yellow(c.short)} ${c.subject} ${style.dim(`(${c.author}, ${formatRelativeTime(c.at)})`)}`,
      );
    }
  }
  return lines;
}

function renderNetworkTab(state: TuiState, style: Style): string[] {
  const sel = selectedProject(state);
  if (!sel) return [style.dim("  No app selected.")];
  const detail = state.detail?.serviceId === sel.service.id ? state.detail : null;
  const lines = [
    `  ${style.bold(sel.project.name)} Network & Exposure  ${style.dim("[t: toggle quick tunnel]")}`,
    "",
    style.bold("  Cloudflare Tunnel"),
  ];
  const t = detail?.tunnel;
  if (!t) {
    lines.push(style.dim("  Loading tunnel status..."));
  } else {
    lines.push(
      `  ${style.dim("State:")} ${colorStatus(t.state, style)}   ${style.dim("Kind:")} ${t.kind ?? "none"}   ${style.dim("Auto-start:")} ${t.autoStart ? "yes" : "no"}`,
    );
    if (t.publicUrl) lines.push(`  ${style.dim("URL:")}   ${style.cyan(t.publicUrl)}`);
    if (t.error) lines.push(`  ${style.dim("Error:")} ${style.red(t.error)}`);
  }

  lines.push("");
  lines.push(style.bold("  Custom Domains (HTTPS via Caddy)"));
  const domains = detail?.domains;
  if (!domains) {
    lines.push(style.dim("  Loading domains..."));
  } else if (domains.length === 0) {
    lines.push(style.dim("  No domains added. Use: selfhost domains add <app> <hostname>"));
  } else {
    for (const d of domains) {
      lines.push(
        `  ${d.hostname.padEnd(30)} ${colorStatus(d.state, style)}  ${style.dim(d.message ?? "")}`,
      );
    }
  }
  return lines;
}

function renderSystemTab(state: TuiState, style: Style): string[] {
  const lines = [style.bold("  Workspace & Engine"), ""];
  if (state.hello) {
    lines.push(
      `  ${style.dim("Daemon:")}   v${state.hello.daemonVersion} (${state.hello.platform.os}/${state.hello.platform.arch})`,
    );
  }
  if (state.whoami) {
    lines.push(
      `  ${style.dim("Signed in:")} ${state.whoami.displayName}${state.whoami.isOwner ? " (Owner)" : ""} · ${state.whoami.workspaceName}`,
    );
  }
  if (state.remoteAccess) {
    const r = state.remoteAccess;
    lines.push(
      `  ${style.dim("Remote:")}   ${r.enabled ? style.green(`on (${r.host}:${r.port})`) : style.dim("off")}  ${style.dim(r.fingerprint)}`,
    );
    if (r.tunnel && r.tunnel.mode !== "off") {
      lines.push(
        `  ${style.dim("Tunnel:")}   ${colorStatus(r.tunnel.state, style)} (${r.tunnel.mode})${r.tunnel.apiUrl ? `  ${r.tunnel.apiUrl}` : ""}`,
      );
    }
  }
  if (state.domainSettings) {
    const ds = state.domainSettings;
    lines.push(
      `  ${style.dim("Caddy:")}    ${colorStatus(ds.caddy.state, style)} (v${ds.caddy.version}, HTTP ${ds.settings.httpPort} / HTTPS ${ds.settings.httpsPort})`,
    );
  }
  if (state.toolchain) {
    lines.push("");
    lines.push(style.bold("  Features"));
    for (const f of state.toolchain.features) {
      const note = f.state === "ready" ? "ready" : `missing ${f.missing.join(", ")}`;
      lines.push(
        `  ${colorStatus(f.state, style).padEnd(20)} ${f.label} ${style.dim(`(${note})`)}`,
      );
    }
  }
  return lines;
}

function renderModalOverlay(
  baseLines: string[],
  state: TuiState,
  cols: number,
  rows: number,
  style: Style,
): string[] {
  if (state.modal.kind === "none") return baseLines;

  let title = "";
  let body: string[] = [];

  if (state.modal.kind === "help") {
    title = " Keyboard Shortcuts ";
    body = [
      "↑/↓ or j/k       Select app",
      "1-6 / Tab        Switch detail tab",
      "d / s / r        Deploy / Stop / Restart app",
      "PgUp/PgDn, g/G   Scroll logs (on Logs tab)",
      "v                Toggle secret values (on Env tab)",
      "f / p            Git fetch / pull (on Git tab)",
      "t                Toggle quick tunnel (on Network tab)",
      ": or /           Run command in app folder (exec)",
      "w                Switch workspace",
      "R                Refresh now",
      "?                Toggle this help",
      "q / Ctrl+C       Quit",
    ];
  } else if (state.modal.kind === "workspaces") {
    const selectedIdx = state.modal.selectedIndex;
    title = " Switch Workspace (Enter to select, Esc to close) ";
    if (state.workspaces.length === 0) {
      body = ["No saved workspaces. Run `selfhost login` or `selfhost join <link>`."];
    } else {
      body = state.workspaces.map((ws, idx) => {
        const cur = ws.id === state.activeWorkspaceId ? "*" : " ";
        const ptr = idx === selectedIdx ? "▸" : " ";
        return `${ptr} ${cur} ${ws.label} [${ws.kind}] ${ws.endpoint}`;
      });
    }
  } else if (state.modal.kind === "exec") {
    const sel = selectedProject(state);
    title = ` Run Command in ${sel?.project.name ?? "app"} (Enter to run, Esc to close) `;
    body = [
      `> ${state.modal.input}${state.modal.running ? " (running...)" : "█"}`,
      "─".repeat(Math.min(60, Math.max(20, cols - 12))),
      ...state.modal.output.slice(-12),
    ];
  }

  const boxW = Math.min(
    cols - 4,
    Math.max(44, ...body.map((b) => stripAnsi(b).length + 4), title.length + 4),
  );
  const innerW = Math.max(10, boxW - 2);
  const top = `┌${title}${"─".repeat(Math.max(0, innerW - title.length))}┐`;
  const bottom = `└${"─".repeat(innerW)}┘`;
  const boxLines = [
    style.cyan(top),
    ...body.map((b) => `${style.cyan("│")}${fitLine(` ${b}`, innerW)}${style.cyan("│")}`),
    style.cyan(bottom),
  ];

  const startRow = Math.max(1, Math.floor((rows - boxLines.length) / 2));
  const startCol = Math.max(0, Math.floor((cols - boxW) / 2));
  const result = [...baseLines];

  for (let i = 0; i < boxLines.length; i++) {
    const rowIdx = startRow + i;
    if (rowIdx >= rows - 1) break;
    const prefix = " ".repeat(startCol);
    result[rowIdx] = fitLine(`${prefix}${boxLines[i]}`, cols);
  }
  return result;
}

/** Render the entire TUI frame for a terminal of `(cols, rows)` dimensions. */
export function renderFrame(state: TuiState, cols: number, rows: number, style: Style): string {
  const safeCols = Math.max(40, cols);
  const safeRows = Math.max(12, rows);

  const liveBadge = state.connected ? style.green("● LIVE") : style.yellow("○ POLL");
  const ver = state.hello ? `v${state.hello.daemonVersion}` : "";
  const header = fitLine(
    ` ${style.bold("SelfHost Helper")}  ${style.cyan(state.workspaceLabel)}  ${liveBadge}  ${style.dim(ver)}`,
    safeCols,
  );

  const tabStr = TUI_TABS.map((t) =>
    t.id === state.tab
      ? style.bold(style.cyan(`[${t.key}:${t.label}]`))
      : style.dim(` ${t.key}:${t.label} `),
  ).join(" ");
  const tabLine = fitLine(` ${tabStr}`, safeCols);
  const divider = style.dim("─".repeat(safeCols));

  const bodyHeight = Math.max(4, safeRows - 5);
  const sidebarW = safeCols >= 76 ? Math.min(30, Math.max(22, Math.floor(safeCols * 0.28))) : 0;
  const detailW = sidebarW > 0 ? safeCols - sidebarW - 1 : safeCols;

  let detailRaw: string[];
  switch (state.tab) {
    case "overview":
      detailRaw = renderOverviewTab(state, detailW, style);
      break;
    case "logs":
      detailRaw = renderLogsTab(state, bodyHeight, style);
      break;
    case "env":
      detailRaw = renderEnvTab(state, style);
      break;
    case "git":
      detailRaw = renderGitTab(state, style);
      break;
    case "network":
      detailRaw = renderNetworkTab(state, style);
      break;
    case "system":
      detailRaw = renderSystemTab(state, style);
      break;
  }

  const detailLines = Array.from({ length: bodyHeight }, (_, i) =>
    fitLine(detailRaw[i] ?? "", detailW),
  );

  const bodyLines: string[] = [];
  if (sidebarW > 0) {
    const leftLines = renderSidebar(state, sidebarW, bodyHeight, style);
    const sep = style.dim("│");
    for (let i = 0; i < bodyHeight; i++) {
      bodyLines.push(`${leftLines[i]}${sep}${detailLines[i]}`);
    }
  } else {
    bodyLines.push(...detailLines);
  }

  const statusText = state.errorMessage
    ? style.red(` ! ${state.errorMessage}`)
    : state.statusMessage
      ? style.dim(` ${state.statusMessage}`)
      : style.dim(
          ` ${state.lastUpdatedAt ? `Updated ${formatRelativeTime(state.lastUpdatedAt)}` : ""}`,
        );
  const footer1 = fitLine(statusText, safeCols);
  const footer2 = fitLine(
    style.dim(
      " ↑/↓ App · 1-6/Tab View · d Deploy · s Stop · r Restart · : Exec · w Workspace · ? Help · q Quit",
    ),
    safeCols,
  );

  const frameLines = renderModalOverlay(
    [header, tabLine, divider, ...bodyLines, footer1, footer2],
    state,
    safeCols,
    safeRows,
    style,
  );

  return `\x1b[H${frameLines.join("\r\n")}`;
}
