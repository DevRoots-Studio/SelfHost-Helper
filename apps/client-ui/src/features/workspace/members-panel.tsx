import { useMutation, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Card, Notice } from "../../components/ui";
import { keys, useDaemon } from "../../lib/broker/hooks";
import { errorMessage } from "../../lib/errors";
import { useMe, useRoles } from "./use-workspace";

export function MembersPanel({ connectionId }: { connectionId: string }) {
  const daemon = useDaemon(connectionId);
  const queryClient = useQueryClient();
  const { me, can } = useMe(connectionId);
  const roles = useRoles(connectionId);
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? "Unknown role";

  const { data: members } = useSuspenseQuery({
    queryKey: keys.daemon(connectionId, "members"),
    queryFn: () => daemon.members.list(),
  });

  const remove = useMutation({
    mutationFn: (userId: string) => daemon.members.remove({ userId }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: keys.daemon(connectionId, "members") }),
  });

  return (
    <div className="flex flex-col gap-4">
      <Card title="Members">
        {remove.isError && <Notice tone="error">{errorMessage(remove.error)}</Notice>}
        <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 py-2">
              <div>
                <div className="font-medium">
                  {m.displayName}
                  {m.id === me.userId && (
                    <span className="ml-2 text-xs text-neutral-500">(you)</span>
                  )}
                </div>
                <div className="text-xs text-neutral-500">
                  {m.isOwner ? "Owner" : m.roleIds.map(roleName).join(", ") || "No role"}
                </div>
              </div>
              {can("MANAGE_MEMBERS") && !m.isOwner && m.id !== me.userId && (
                <Button
                  variant="danger"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (
                      confirm(`Remove ${m.displayName}? Their devices are signed out right away.`)
                    ) {
                      remove.mutate(m.id);
                    }
                  }}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>
      {can("MANAGE_MEMBERS") && <InviteCard connectionId={connectionId} />}
    </div>
  );
}

function InviteCard({ connectionId }: { connectionId: string }) {
  const daemon = useDaemon(connectionId);
  const roles = useRoles(connectionId);
  const [roleIds, setRoleIds] = useState<string[]>([]);

  const create = useMutation({
    mutationFn: () => daemon.invites.create({ roleIds, expiresInHours: 72 }),
  });

  const toggle = (id: string) =>
    setRoleIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  return (
    <Card title="Invite someone">
      <div className="flex flex-col gap-3 text-sm">
        <fieldset className="flex flex-wrap gap-3">
          <legend className="mb-1 font-medium">Roles they get</legend>
          {roles.map((r) => (
            <label key={r.id} className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={roleIds.includes(r.id)}
                onChange={() => toggle(r.id)}
              />
              {r.name}
            </label>
          ))}
        </fieldset>
        {create.isError && <Notice tone="error">{errorMessage(create.error)}</Notice>}
        {create.data && (
          <Notice tone="success">
            Invite code:{" "}
            <code className="font-mono text-base font-semibold">{create.data.code}</code>
            <br />
            Share it privately. It works once and expires in 3 days. It won't be shown again.
          </Notice>
        )}
        <Button className="self-start" onClick={() => create.mutate()} disabled={create.isPending}>
          {create.isPending ? "Creating…" : "Create invite code"}
        </Button>
      </div>
    </Card>
  );
}
