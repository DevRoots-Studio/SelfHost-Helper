import { Link } from "@tanstack/react-router";
import { Button, Card } from "../../components/ui";
import { useMe } from "../workspace/use-workspace";
import { ServiceStatus } from "./status";
import { useProjects } from "./use-projects";

/** The workspace's apps, with their status and address (workspace overview). */
export function ProjectList({ connectionId }: { connectionId: string }) {
  const projects = useProjects(connectionId);
  const { can } = useMe(connectionId);
  const addButton = can("PROJECT_CREATE") && (
    <Link to="/w/$connectionId/new" params={{ connectionId }}>
      <Button>Add an app</Button>
    </Link>
  );

  if (projects.length === 0) {
    return (
      <Card title="Your apps">
        <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
          Nothing is running here yet. Pick a folder with a website or app and we'll work out how to
          run it.
        </p>
        {addButton}
      </Card>
    );
  }

  return (
    <Card title="Your apps" actions={addButton}>
      <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
        {projects.map((project) => {
          const service = project.services[0];
          return (
            <li key={project.id} className="flex items-center justify-between gap-3 py-2">
              <Link
                to="/w/$connectionId/p/$projectId"
                params={{ connectionId, projectId: project.id }}
                className="min-w-0 hover:text-indigo-600"
              >
                <div className="truncate font-medium">{project.name}</div>
                {service && <ServiceStatus service={service} />}
              </Link>
              {service?.url && service.status === "running" && (
                <a
                  href={service.url}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 text-sm text-indigo-600 hover:underline"
                >
                  Open ↗
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
