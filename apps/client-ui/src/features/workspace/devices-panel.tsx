import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Button, Card, Notice } from "../../components/ui";
import { keys, useDaemon } from "../../lib/broker/hooks";
import { errorMessage } from "../../lib/errors";
import { useMe } from "./use-workspace";

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "never");

export function DevicesPanel({ connectionId }: { connectionId: string }) {
  const daemon = useDaemon(connectionId);
  const queryClient = useQueryClient();
  const { can } = useMe(connectionId);
  const all = can("MANAGE_MEMBERS");

  const { data: devices } = useSuspenseQuery({
    queryKey: keys.daemon(connectionId, "devices", String(all)),
    queryFn: () => daemon.devices.list({ all }),
  });

  const revoke = useMutation({
    mutationFn: (id: string) => daemon.devices.revoke({ id }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: keys.daemon(connectionId, "devices") }),
  });

  return (
    <Card title={all ? "Paired devices" : "Your devices"}>
      {revoke.isError && <Notice tone="error">{errorMessage(revoke.error)}</Notice>}
      <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
        {devices.map((d) => (
          <li key={d.id} className="flex items-center justify-between gap-3 py-2">
            <div>
              <div className="font-medium">
                {d.name}
                {d.current && <span className="ml-2 text-xs text-neutral-500">(this device)</span>}
              </div>
              <div className="text-xs text-neutral-500">
                {d.platform} · paired {when(d.createdAt)} · last seen {when(d.lastSeenAt)}
              </div>
            </div>
            {!d.current && (
              <Button
                variant="danger"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate(d.id)}
              >
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
