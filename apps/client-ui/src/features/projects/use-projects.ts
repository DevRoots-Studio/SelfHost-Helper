import type { DeploymentState, LogLine, Project } from "@selfhost/contracts";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { keys, useDaemon } from "../../lib/broker/hooks";

const IN_PROGRESS: readonly DeploymentState[] = ["queued", "preparing", "building", "starting"];

/** Something is changing: poll faster. */
export const isBusy = (projects: readonly Project[]) =>
  projects.some((p) =>
    p.services.some((s) => s.latestDeployment && IN_PROGRESS.includes(s.latestDeployment.state)),
  );

export function useProjects(connectionId: string) {
  const daemon = useDaemon(connectionId);
  return useSuspenseQuery({
    queryKey: keys.daemon(connectionId, "projects"),
    queryFn: () => daemon.projects.list(),
    refetchInterval: (q) => (q.state.data && isBusy(q.state.data) ? 1000 : 5000),
  }).data;
}

export function useProject(connectionId: string, projectId: string) {
  const daemon = useDaemon(connectionId);
  return useSuspenseQuery({
    queryKey: keys.daemon(connectionId, "projects", projectId),
    queryFn: () => daemon.projects.get({ id: projectId }),
    refetchInterval: (q) => (q.state.data && isBusy([q.state.data]) ? 1000 : 5000),
  }).data;
}

export function useDeployments(connectionId: string, serviceId: string, live: boolean) {
  const daemon = useDaemon(connectionId);
  return useQuery({
    queryKey: keys.daemon(connectionId, "deployments", serviceId),
    queryFn: () => daemon.services.deployments({ id: serviceId, limit: 10 }),
    refetchInterval: live ? 1000 : 5000,
  });
}

const MAX_LINES = 3000;

/** Follow a service's logs: the recent tail, then new lines by cursor (polled). */
export function useLogTail(connectionId: string, serviceId: string) {
  const daemon = useDaemon(connectionId);
  const [lines, setLines] = useState<LogLine[]>([]);
  const [error, setError] = useState<unknown>(null);
  const cursor = useRef<string | undefined>(undefined);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    cursor.current = undefined;
    setLines([]);
    const poll = async () => {
      try {
        const page = await daemon.services.logs({
          id: serviceId,
          ...(cursor.current !== undefined && { cursor: cursor.current }),
          limit: 1000,
        });
        if (stopped) return;
        cursor.current = page.cursor;
        setError(null);
        if (page.lines.length > 0) {
          setLines((prev) => [...prev, ...page.lines].slice(-MAX_LINES));
        }
      } catch (e) {
        if (!stopped) setError(e);
      }
      if (!stopped) timer = setTimeout(() => void poll(), 1000);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [daemon, serviceId]);

  return { lines, error };
}
