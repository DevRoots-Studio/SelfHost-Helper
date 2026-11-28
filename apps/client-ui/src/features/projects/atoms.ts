import type { Deployment, DeploymentState, LogLine, Project } from "@selfhost/contracts";
import { Atom } from "effect/reactivity";
import { daemon } from "../../lib/broker/atoms";
import { remote, selectRemote } from "../../lib/state/remote";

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
    refreshMs: (projects) => (anyDeploying(projects) ? 1000 : 4000),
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
      refreshMs: (list) => (isDeploying(list[0]) ? 1000 : 5000),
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
