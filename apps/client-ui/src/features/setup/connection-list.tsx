import type { Connection } from "@selfhost/client-sdk";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Card } from "../../components/ui";
import { keys, useBroker } from "../../lib/broker/hooks";

const stateLabel: Record<Connection["state"], { text: string; dot: string }> = {
  connected: { text: "Connected", dot: "bg-emerald-500" },
  unreachable: { text: "Not reachable", dot: "bg-amber-500" },
  unauthorized: { text: "Needs pairing again", dot: "bg-red-500" },
};

/** The workspaces this client is paired with (04-client "All workspaces"). */
export function ConnectionList() {
  const broker = useBroker();
  const { data: connections } = useSuspenseQuery({
    queryKey: keys.connections,
    queryFn: () => broker.connections.list(),
  });
  if (connections.length === 0) return null;

  return (
    <Card title="Your workspaces">
      <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
        {connections.map((c) => (
          <li key={c.id}>
            <Link
              to="/w/$connectionId"
              params={{ connectionId: c.id }}
              className="flex items-center justify-between gap-3 py-2 hover:text-indigo-600"
            >
              <span className="font-medium">{c.label}</span>
              <span className="flex items-center gap-2 text-xs text-neutral-500">
                <span className={`size-2 rounded-full ${stateLabel[c.state].dot}`} />
                {stateLabel[c.state].text}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
