import type {
  Deployment,
  DeploymentState,
  HistoryRange,
  LogLine,
  Project,
  TerminalLine,
  TerminalSession,
} from "@selfhost/contracts";
import { Atom } from "effect/reactivity";
import { daemon } from "../../lib/broker/atoms";
import { replaceEqualDeep } from "../../lib/state/equal";
import { remote, selectRemote } from "../../lib/state/remote";
import { idlePoll } from "../../lib/state/live";

export const IN_PROGRESS: readonly DeploymentState[] = [
  "queued",
  "preparing",
  "building",
  "starting",
];

export const isDeploying = (d: Deployment | null | undefined) =>
  !!d && IN_PROGRESS.includes(d.state);

/** Something is changing: poll faster. */
const anyDeploying = (projects: readonly Project[]) =>
  projects.some((p) => p.services.some((s) => isDeploying(s.latestDeployment)));

/** All apps of a workspace, with live status. One poll feeds the sidebar, home and app pages. */
export const projectsAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).projects.list(), {
    label: `projects:${connectionId}`,
    refreshMs: (projects) => (anyDeploying(projects) ? 1000 : idlePoll(connectionId, 4000)),
  }),
);

/** One app, sliced out of the list (no extra request; re-renders only when it changes). */
export const projectAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, projectId] = key.split(":") as [string, string];
  return selectRemote(
    projectsAtom(connectionId),
    (projects) => projects.find((p) => p.id === projectId) ?? null,
    `project:${key}`,
  );
});

export const deploymentsAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return remote(
    async () => (await daemon(connectionId)).services.deployments({ id: serviceId, limit: 20 }),
    {
      label: `deployments:${key}`,
      refreshMs: (list) => (isDeploying(list[0]) ? 1000 : idlePoll(connectionId, 5000)),
    },
  );
});

export const envAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return remote(async () => (await daemon(connectionId)).services.env({ id: serviceId }), {
    label: `env:${key}`,
  });
});

const MAX_LINES = 5000;

export interface LogTail {
  lines: readonly LogLine[];
  error: unknown;
}

/**
 * A service's logs: the recent tail, then new lines by cursor, polled once a second while
 * something shows them. Publishes only when lines arrive or the error changes.
 */
export const logTailAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return Atom.make((get): LogTail => {
    let stopped = false;
    let cursor: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let state: LogTail = { lines: [], error: null };
    const poll = async () => {
      try {
        const client = await daemon(connectionId);
        const page = await client.services.logs({
          id: serviceId,
          ...(cursor !== undefined && { cursor }),
          limit: 1000,
        });
        if (stopped) return;
        cursor = page.cursor;
        if (page.lines.length > 0 || state.error !== null) {
          state = { lines: [...state.lines, ...page.lines].slice(-MAX_LINES), error: null };
          get.setSelf(state);
        }
      } catch (error) {
        if (stopped) return;
        if (state.error === null) {
          state = { ...state, error };
          get.setSelf(state);
        }
      }
      if (!stopped) timer = setTimeout(() => void poll(), 1000);
    };
    get.addFinalizer(() => {
      stopped = true;
      clearTimeout(timer);
    });
    void poll();
    return state;
  }).pipe(Atom.withLabel(`logs:${key}`));
});

/** A folder of an app, listed one level at a time for the file tree. */
export const folderAtom = Atom.family((key: `${string}:${string}:${string}`) => {
  const [connectionId, serviceId, ...rest] = key.split(":") as [string, string, ...string[]];
  const path = rest.join(":");
  return remote(async () => (await daemon(connectionId)).files.list({ id: serviceId, path }), {
    label: `folder:${key}`,
    refreshMs: 5000,
  });
});

/** Whether a tunnel is on and its public address; polls faster while it's coming up. */
export const tunnelAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return remote(async () => (await daemon(connectionId)).tunnels.get({ id: serviceId }), {
    label: `tunnel:${key}`,
    refreshMs: (t) =>
      t.state === "installing" || t.state === "starting" ? 1000 : idlePoll(connectionId, 4000),
  });
});

/** An app's domains, polled quickly while one is waiting for its certificate. */
export const domainsAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return remote(async () => (await daemon(connectionId)).domains.list({ id: serviceId }), {
    label: `domains:${key}`,
    refreshMs: (list) => (list.some((d) => d.state === "waiting") ? 3000 : 30_000),
  });
});

/** A service's automatic deployments: push-to-deploy and its schedule (ADR-0034, ADR-0048). */
export const automationAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return remote(async () => (await daemon(connectionId)).automation.get({ id: serviceId }), {
    label: `automation:${key}`,
    refreshMs: () => idlePoll(connectionId, 30_000),
  });
});

const MAX_TERMINAL_LINES = 5000;

export interface TerminalFeed {
  sessions: readonly TerminalSession[];
  lines: readonly TerminalLine[];
  error: unknown;
}

/**
 * The console of a service: its recent commands and their output, followed by cursor. Polls
 * fast while a command runs. Publishes only when something changed.
 */
export const terminalAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return Atom.make((get): TerminalFeed => {
    let stopped = false;
    let cursor: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let state: TerminalFeed = { sessions: [], lines: [], error: null };
    const poll = async () => {
      let busy = false;
      try {
        const feed = await (
          await daemon(connectionId)
        ).terminal.feed({
          id: serviceId,
          ...(cursor !== undefined && { cursor }),
        });
        if (stopped) return;
        // Cleared elsewhere: the server's cursor moved back, start over.
        const reset = cursor !== undefined && feed.cursor < cursor;
        cursor = feed.cursor;
        busy = feed.sessions.some((s) => s.state === "running");
        const sessions = replaceEqualDeep(state.sessions, feed.sessions);
        const lines = reset
          ? feed.lines
          : feed.lines.length > 0
            ? [...state.lines, ...feed.lines].slice(-MAX_TERMINAL_LINES)
            : state.lines;
        if (sessions !== state.sessions || lines !== state.lines || state.error !== null) {
          state = { sessions, lines, error: null };
          get.setSelf(state);
        }
      } catch (error) {
        if (stopped) return;
        if (state.error === null) {
          state = { ...state, error };
          get.setSelf(state);
        }
      }
      if (!stopped) timer = setTimeout(() => void poll(), busy ? 300 : 1500);
    };
    get.addFinalizer(() => {
      stopped = true;
      clearTimeout(timer);
    });
    void poll();
    return state;
  }).pipe(Atom.withLabel(`terminal:${key}`));
});

/** A service's recorded CPU and memory over a range (ADR-0050), refreshed every minute. */
export const historyAtom = Atom.family((key: `${string}:${string}:${HistoryRange}`) => {
  const [connectionId, serviceId, range] = key.split(":") as [string, string, HistoryRange];
  return remote(async () => (await daemon(connectionId)).stats.history({ id: serviceId, range }), {
    label: `history:${key}`,
    refreshMs: () => 60_000,
  });
});

/** CPU and memory of a service's process tree, refreshed at the engine's sampling interval. */
export const statsAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return remote(async () => (await daemon(connectionId)).stats.get({ id: serviceId }), {
    label: `stats:${key}`,
    refreshMs: (s) => s.intervalMs,
  });
});
