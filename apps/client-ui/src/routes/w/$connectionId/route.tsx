import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, Outlet, createFileRoute } from "@tanstack/react-router";
import { Notice } from "../../../components/ui";
import { keys, useBroker } from "../../../lib/broker/hooks";

export const Route = createFileRoute("/w/$connectionId")({
  component: WorkspaceLayout,
});

const tabs = [
  { to: "/w/$connectionId", label: "Overview", exact: true },
  { to: "/w/$connectionId/members", label: "Members" },
  { to: "/w/$connectionId/roles", label: "Roles" },
  { to: "/w/$connectionId/devices", label: "Devices" },
  { to: "/w/$connectionId/audit", label: "Activity" },
] as const;

function WorkspaceLayout() {
  const { connectionId } = Route.useParams();
  const broker = useBroker();
  const { data: connections } = useSuspenseQuery({
    queryKey: keys.connections,
    queryFn: () => broker.connections.list(),
  });
  const connection = connections.find((c) => c.id === connectionId);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <header className="flex flex-col gap-3">
        <Link to="/" className="text-sm text-neutral-500 hover:text-indigo-600">
          ← All workspaces
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">
          {connection?.label ?? "Workspace"}
        </h1>
        <nav className="flex gap-1 border-b border-neutral-200 dark:border-neutral-800">
          {tabs.map((tab) => (
            <Link
              key={tab.to}
              to={tab.to}
              params={{ connectionId }}
              activeOptions={{ exact: "exact" in tab }}
              className="-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
              activeProps={{
                className: "border-indigo-600! text-neutral-900! dark:text-neutral-100!",
              }}
            >
              {tab.label}
            </Link>
          ))}
        </nav>
      </header>
      {connection ? (
        <Outlet />
      ) : (
        <Notice tone="error">This workspace is not paired on this device.</Notice>
      )}
    </div>
  );
}
