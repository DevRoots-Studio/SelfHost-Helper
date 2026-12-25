/** Interactive terminal dashboard loop (`selfhost ui` / `selfhost top`). */
import type { DaemonClient } from "@selfhost/client-sdk";
import { UsageError } from "../core/args.js";
import type { CliContext } from "../core/context.js";
import { parseKeys, type KeyEvent } from "./keys.js";
import { renderFrame } from "./render.js";
import {
  createInitialTuiState,
  nextTab,
  selectedProject,
  TUI_TABS,
  type SelectedAppDetail,
  type TuiState,
} from "./state.js";

const ENTER_ALT_SCREEN = "\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H";
const LEAVE_ALT_SCREEN = "\x1b[0m\x1b[?25h\x1b[?1049l";

const MAX_LOG_BUFFER = 1000;

function emptyDetail(serviceId: string): SelectedAppDetail {
  return {
    serviceId,
    deployments: [],
    stats: null,
    logs: [],
    logCursor: undefined,
    env: null,
    gitStatus: null,
    gitLog: null,
    tunnel: null,
    domains: null,
    terminalSessions: [],
    terminalLines: [],
  };
}

/** Run the full-screen interactive terminal dashboard until the user quits (`q` / Ctrl+C). */
export async function runTuiApp(ctx: CliContext): Promise<number> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new UsageError(
      'The interactive dashboard ("selfhost ui") requires an interactive terminal (TTY).',
    );
  }

  const initial = await ctx.target();
  let workspace = initial.workspace;
  let activeClient: DaemonClient = initial.client;
  const workspaces = ctx.sessions.vault.list();
  const state: TuiState = createInitialTuiState(
    workspace?.label ?? "Local daemon",
    workspaces,
    workspace?.id ?? null,
  );

  let running = true;
  let streamAbort = new AbortController();
  let pollTimer: ReturnType<typeof setInterval> | undefined;
  let renderPending = false;

  const draw = () => {
    if (!running) return;
    renderPending = false;
    const cols = process.stdout.columns || 100;
    const rows = process.stdout.rows || 30;
    process.stdout.write(renderFrame(state, cols, rows, ctx.style));
  };

  const scheduleDraw = () => {
    if (renderPending || !running) return;
    renderPending = true;
    queueMicrotask(draw);
  };

  const setStatus = (msg: string | null, isError = false) => {
    if (isError) {
      state.errorMessage = msg;
      state.statusMessage = null;
    } else {
      state.statusMessage = msg;
      state.errorMessage = null;
    }
    scheduleDraw();
  };

  const loadWorkspaceOverview = async () => {
    try {
      const [hello, whoami, projects, categories] = await Promise.all([
        activeClient.system.hello().catch(() => null),
        activeClient.auth.whoami().catch(() => null),
        activeClient.projects.list(),
        activeClient.categories.list().catch(() => []),
      ]);
      state.hello = hello;
      state.whoami = whoami;
      if (whoami && !workspace?.customLabel) {
        state.workspaceLabel = whoami.workspaceName;
      }
      state.projects = projects;
      state.categories = categories;
      if (state.selectedIndex >= projects.length) {
        state.selectedIndex = Math.max(0, projects.length - 1);
      }
      state.loading = false;
      state.lastUpdatedAt = Date.now();
      state.errorMessage = null;
      scheduleDraw();
    } catch (error) {
      state.loading = false;
      setStatus(error instanceof Error ? error.message : String(error), true);
    }
  };

  const loadSelectedDetail = async (forceResetLogs = false) => {
    if (state.tab === "system") {
      try {
        const [toolchain, domainSettings, remoteAccess] = await Promise.all([
          activeClient.toolchain.get().catch(() => null),
          activeClient.domains.settings().catch(() => null),
          activeClient.remoteAccess.get().catch(() => null),
        ]);
        state.toolchain = toolchain;
        state.domainSettings = domainSettings;
        state.remoteAccess = remoteAccess;
        state.lastUpdatedAt = Date.now();
        scheduleDraw();
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error), true);
      }
      return;
    }

    const sel = selectedProject(state);
    if (!sel) {
      state.detail = null;
      scheduleDraw();
      return;
    }
    const { service } = sel;
    if (!state.detail || state.detail.serviceId !== service.id || forceResetLogs) {
      state.detail = emptyDetail(service.id);
      state.logScrollOffset = 0;
    }
    const detail = state.detail;

    try {
      if (state.tab === "overview") {
        const [stats, deployments] = await Promise.all([
          activeClient.stats.get({ id: service.id }).catch(() => null),
          activeClient.services.deployments({ id: service.id, limit: 10 }).catch(() => []),
        ]);
        if (state.detail?.serviceId !== service.id) return;
        detail.stats = stats;
        detail.deployments = deployments;
      } else if (state.tab === "logs") {
        const res = await activeClient.services.logs({
          id: service.id,
          ...(detail.logCursor ? { cursor: detail.logCursor } : {}),
          limit: 300,
        });
        if (state.detail?.serviceId !== service.id) return;
        detail.logCursor = res.cursor;
        if (res.lines.length > 0) {
          detail.logs = [...detail.logs, ...res.lines].slice(-MAX_LOG_BUFFER);
        }
      } else if (state.tab === "env") {
        const env = await activeClient.services.env({ id: service.id });
        if (state.detail?.serviceId !== service.id) return;
        detail.env = env;
      } else if (state.tab === "git") {
        const [gitStatus, gitLogRes] = await Promise.all([
          activeClient.git.status({ id: service.id }),
          activeClient.git.log({ id: service.id, limit: 10, skip: 0 }).catch(() => ({
            commits: [],
            more: false,
          })),
        ]);
        if (state.detail?.serviceId !== service.id) return;
        detail.gitStatus = gitStatus;
        detail.gitLog = gitLogRes.commits;
      } else if (state.tab === "network") {
        const [tunnel, domains] = await Promise.all([
          activeClient.tunnels.get({ id: service.id }).catch(() => null),
          activeClient.domains.list({ id: service.id }).catch(() => null),
        ]);
        if (state.detail?.serviceId !== service.id) return;
        detail.tunnel = tunnel;
        detail.domains = domains;
      }
      state.lastUpdatedAt = Date.now();
      scheduleDraw();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), true);
    }
  };

  const refreshAll = async (forceResetLogs = false) => {
    await loadWorkspaceOverview();
    await loadSelectedDetail(forceResetLogs);
  };

  const startEventStream = () => {
    streamAbort.abort();
    streamAbort = new AbortController();
    const signal = streamAbort.signal;
    void (async () => {
      while (running && !signal.aborted) {
        try {
          const stream = await activeClient.events.stream(undefined, { signal });
          state.connected = true;
          scheduleDraw();
          for await (const _event of stream) {
            if (!running || signal.aborted) break;
            void refreshAll(false);
          }
        } catch {
          state.connected = false;
          scheduleDraw();
        }
        if (!running || signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    })();
  };

  const switchWorkspace = async (workspaceId: string) => {
    try {
      const ws = ctx.sessions.vault.setActive(workspaceId);
      const resolved = await ctx.sessions.resolveTarget({ workspace: ws.id });
      workspace = resolved.workspace;
      activeClient = resolved.client;
      state.workspaceLabel = ws.label;
      state.activeWorkspaceId = ws.id;
      state.workspaces = ctx.sessions.vault.list();
      state.selectedIndex = 0;
      state.detail = null;
      state.modal = { kind: "none" };
      setStatus(`Switched to ${ws.label}`);
      startEventStream();
      await refreshAll(true);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), true);
    }
  };

  const runExecModalCommand = async () => {
    if (state.modal.kind !== "exec" || state.modal.running) return;
    const command = state.modal.input.trim();
    const sel = selectedProject(state);
    if (!command || !sel) return;
    state.modal.running = true;
    state.modal.output = [`$ ${command}`];
    scheduleDraw();
    try {
      const initial = await activeClient.terminal.feed({ id: sel.service.id });
      let cursor = initial.cursor;
      const session = await activeClient.terminal.run({ id: sel.service.id, command });
      while (running && state.modal.kind === "exec") {
        const feed = await activeClient.terminal.feed({ id: sel.service.id, cursor });
        cursor = feed.cursor;
        for (const line of feed.lines) {
          if (line.sessionId === session.id && line.stream !== "stdin") {
            state.modal.output.push(line.text);
          }
        }
        const latest = feed.sessions.find((s) => s.id === session.id);
        scheduleDraw();
        if (latest && latest.state !== "running") {
          state.modal.output.push(`[exit ${latest.exitCode ?? "?"}]`);
          state.modal.running = false;
          state.modal.input = "";
          scheduleDraw();
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } catch (error) {
      if (state.modal.kind === "exec") {
        state.modal.output.push(`Error: ${error instanceof Error ? error.message : String(error)}`);
        state.modal.running = false;
        scheduleDraw();
      }
    }
  };

  const runAppAction = async (
    action: "deploy" | "stop" | "restart" | "fetch" | "pull" | "tunnel",
  ) => {
    const sel = selectedProject(state);
    if (!sel) return;
    const { project, service } = sel;
    try {
      if (action === "deploy") {
        setStatus(`Deploying ${project.name}...`);
        const dep = await activeClient.services.deploy({ id: service.id });
        setStatus(`Queued deployment #${dep.number} for ${project.name}`);
      } else if (action === "stop") {
        setStatus(`Stopping ${project.name}...`);
        await activeClient.services.stop({ id: service.id });
        setStatus(`Stopped ${project.name}`);
      } else if (action === "restart") {
        setStatus(`Restarting ${project.name}...`);
        if (service.status === "running" || service.status === "starting") {
          await activeClient.services.stop({ id: service.id });
        }
        const dep = await activeClient.services.deploy({ id: service.id });
        setStatus(`Restarting ${project.name} (deployment #${dep.number})`);
      } else if (action === "fetch") {
        setStatus(`Fetching remotes for ${project.name}...`);
        await activeClient.git.fetch({ id: service.id });
        setStatus(`Fetched ${project.name}`);
      } else if (action === "pull") {
        setStatus(`Pulling ${project.name}...`);
        await activeClient.git.pull({ id: service.id });
        setStatus(`Pulled ${project.name}`);
      } else if (action === "tunnel") {
        const cur = state.detail?.tunnel;
        if (
          cur &&
          (cur.state === "online" || cur.state === "starting" || cur.state === "installing")
        ) {
          setStatus(`Stopping tunnel for ${project.name}...`);
          await activeClient.tunnels.stop({ id: service.id });
          setStatus(`Stopped tunnel for ${project.name}`);
        } else {
          setStatus(`Starting quick tunnel for ${project.name}...`);
          await activeClient.tunnels.start({ id: service.id, kind: "quick", autoStart: false });
          setStatus(`Started quick tunnel for ${project.name}`);
        }
      }
      await refreshAll(false);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), true);
    }
  };

  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const quit = () => {
    if (!running) return;
    running = false;
    streamAbort.abort();
    if (pollTimer) clearInterval(pollTimer);
    resolveDone();
  };

  const handleKey = (key: KeyEvent) => {
    if (key.type === "ctrl-c") {
      quit();
      return;
    }

    // Modal input handling first
    if (state.modal.kind === "help") {
      if (
        key.type === "escape" ||
        key.type === "enter" ||
        (key.type === "char" && (key.char === "?" || key.char === "q"))
      ) {
        state.modal = { kind: "none" };
        scheduleDraw();
      }
      return;
    }

    if (state.modal.kind === "workspaces") {
      if (key.type === "escape" || (key.type === "char" && key.char === "q")) {
        state.modal = { kind: "none" };
        scheduleDraw();
        return;
      }
      if (key.type === "up" || (key.type === "char" && key.char === "k")) {
        state.modal.selectedIndex = Math.max(0, state.modal.selectedIndex - 1);
        scheduleDraw();
        return;
      }
      if (key.type === "down" || (key.type === "char" && key.char === "j")) {
        state.modal.selectedIndex = Math.min(
          Math.max(0, state.workspaces.length - 1),
          state.modal.selectedIndex + 1,
        );
        scheduleDraw();
        return;
      }
      if (key.type === "enter") {
        const picked = state.workspaces[state.modal.selectedIndex];
        if (picked) void switchWorkspace(picked.id);
        else {
          state.modal = { kind: "none" };
          scheduleDraw();
        }
      }
      return;
    }

    if (state.modal.kind === "exec") {
      if (key.type === "escape") {
        state.modal = { kind: "none" };
        scheduleDraw();
        return;
      }
      if (key.type === "enter") {
        void runExecModalCommand();
        return;
      }
      if (key.type === "backspace") {
        state.modal.input = state.modal.input.slice(0, -1);
        scheduleDraw();
        return;
      }
      if (key.type === "char") {
        state.modal.input += key.char;
        scheduleDraw();
      }
      return;
    }

    // Main screen navigation & shortcuts
    if (key.type === "char" && key.char === "q") {
      quit();
      return;
    }
    if (key.type === "char" && key.char === "?") {
      state.modal = { kind: "help" };
      scheduleDraw();
      return;
    }
    if (key.type === "char" && key.char === "w") {
      state.workspaces = ctx.sessions.vault.list();
      const idx = Math.max(
        0,
        state.workspaces.findIndex((w) => w.id === state.activeWorkspaceId),
      );
      state.modal = { kind: "workspaces", selectedIndex: idx };
      scheduleDraw();
      return;
    }
    if (key.type === "char" && (key.char === ":" || key.char === "/")) {
      if (selectedProject(state)) {
        state.modal = { kind: "exec", input: "", running: false, output: [] };
        scheduleDraw();
      }
      return;
    }

    if (key.type === "up" || (key.type === "char" && key.char === "k")) {
      if (state.selectedIndex > 0) {
        state.selectedIndex--;
        state.logScrollOffset = 0;
        scheduleDraw();
        void loadSelectedDetail(true);
      }
      return;
    }
    if (key.type === "down" || (key.type === "char" && key.char === "j")) {
      if (state.selectedIndex < state.projects.length - 1) {
        state.selectedIndex++;
        state.logScrollOffset = 0;
        scheduleDraw();
        void loadSelectedDetail(true);
      }
      return;
    }

    if (key.type === "tab" || key.type === "right" || (key.type === "char" && key.char === "l")) {
      state.tab = nextTab(state.tab, 1);
      scheduleDraw();
      void loadSelectedDetail(false);
      return;
    }
    if (
      key.type === "shift-tab" ||
      key.type === "left" ||
      (key.type === "char" && key.char === "h")
    ) {
      state.tab = nextTab(state.tab, -1);
      scheduleDraw();
      void loadSelectedDetail(false);
      return;
    }

    if (key.type === "char") {
      const tabMatch = TUI_TABS.find((t) => t.key === key.char);
      if (tabMatch) {
        state.tab = tabMatch.id;
        scheduleDraw();
        void loadSelectedDetail(false);
        return;
      }
      if (key.char === "d") return void runAppAction("deploy");
      if (key.char === "s") return void runAppAction("stop");
      if (key.char === "r") return void runAppAction("restart");
      if (key.char === "R") {
        setStatus("Refreshing...");
        return void refreshAll(false);
      }
      if (key.char === "v" && state.tab === "env") {
        state.revealSecrets = !state.revealSecrets;
        scheduleDraw();
        return;
      }
      if (key.char === "f" && state.tab === "git") return void runAppAction("fetch");
      if (key.char === "p" && state.tab === "git") return void runAppAction("pull");
      if (key.char === "t" && state.tab === "network") return void runAppAction("tunnel");
      if (key.char === "G" && state.tab === "logs") {
        state.logScrollOffset = 0;
        scheduleDraw();
        return;
      }
      if (key.char === "g" && state.tab === "logs") {
        const count = state.detail?.logs.length ?? 0;
        state.logScrollOffset = Math.max(0, count - 10);
        scheduleDraw();
        return;
      }
    }

    if (state.tab === "logs") {
      const count = state.detail?.logs.length ?? 0;
      if (key.type === "pageup") {
        state.logScrollOffset = Math.min(Math.max(0, count - 5), state.logScrollOffset + 10);
        scheduleDraw();
      } else if (key.type === "pagedown") {
        state.logScrollOffset = Math.max(0, state.logScrollOffset - 10);
        scheduleDraw();
      } else if (key.type === "home") {
        state.logScrollOffset = Math.max(0, count - 10);
        scheduleDraw();
      } else if (key.type === "end") {
        state.logScrollOffset = 0;
        scheduleDraw();
      }
    }
  };

  // Enter raw alternate-screen mode
  const stdin = process.stdin;
  const wasRaw = stdin.isRaw;
  stdin.setRawMode(true);
  stdin.resume();
  process.stdout.write(ENTER_ALT_SCREEN);

  const onData = (chunk: Buffer) => {
    for (const ev of parseKeys(chunk.toString("utf8"))) {
      handleKey(ev);
    }
  };
  const onResize = () => scheduleDraw();
  const onSig = () => quit();

  stdin.on("data", onData);
  process.stdout.on("resize", onResize);
  process.once("SIGINT", onSig);
  process.once("SIGTERM", onSig);

  try {
    draw();
    await refreshAll(true);
    setStatus(null);
    startEventStream();
    pollTimer = setInterval(() => {
      if (!running) return;
      if (state.tab === "overview" || state.tab === "logs") {
        void loadSelectedDetail(false);
      }
      if (!state.connected) {
        void loadWorkspaceOverview();
      }
    }, 2500);
    await donePromise;
  } finally {
    stdin.off("data", onData);
    process.stdout.off("resize", onResize);
    process.off("SIGINT", onSig);
    process.off("SIGTERM", onSig);
    stdin.setRawMode(Boolean(wasRaw));
    stdin.pause();
    process.stdout.write(LEAVE_ALT_SCREEN);
  }

  return 0;
}
