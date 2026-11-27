import { useSuspenseQuery } from "@tanstack/react-query";
import { Card, Notice } from "../../components/ui";
import { keys, useDaemon } from "../../lib/broker/hooks";
import { useMe } from "./use-workspace";

/** Plain-language labels for audit actions; unknown ones fall back to the raw action. */
const LABELS: Record<string, string> = {
  "workspace.owner_claimed": "became the owner",
  "member.joined": "joined with an invite",
  "member.removed": "removed a member",
  "member.roles_changed": "changed a member's roles",
  "invite.created": "created an invite",
  "invite.revoked": "revoked an invite",
  "role.created": "created a role",
  "role.updated": "edited a role",
  "role.deleted": "deleted a role",
  "device.revoked": "signed out a device",
};

export function AuditPanel({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  if (!can("VIEW_AUDIT_LOG")) {
    return <Notice>You don't have permission to see the activity log.</Notice>;
  }
  return <AuditList connectionId={connectionId} />;
}

function AuditList({ connectionId }: { connectionId: string }) {
  const daemon = useDaemon(connectionId);
  const { data: members } = useSuspenseQuery({
    queryKey: keys.daemon(connectionId, "members"),
    queryFn: () => daemon.members.list(),
  });
  const { data: events } = useSuspenseQuery({
    queryKey: keys.daemon(connectionId, "audit"),
    queryFn: () => daemon.audit.list({ limit: 100 }),
  });
  const who = (id: string | null) => members.find((m) => m.id === id)?.displayName ?? "Someone";

  return (
    <Card title="Activity">
      <ul className="flex flex-col divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
        {events.map((e) => (
          <li key={e.id} className="flex justify-between gap-3 py-2">
            <span>
              <span className="font-medium">{who(e.actorUserId)}</span>{" "}
              {LABELS[e.action] ?? e.action}
            </span>
            <span className="shrink-0 text-xs text-neutral-500">
              {new Date(e.at).toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
