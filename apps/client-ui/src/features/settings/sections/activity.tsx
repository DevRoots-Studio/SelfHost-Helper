import { Alert, SettingsSection } from "../../../components/ui";
import { useRemote } from "../../../lib/state/remote";
import { auditAtom, membersAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-layout";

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
  "project.created": "added an app",
  "project.deleted": "removed an app",
  "service.deployed": "started an app",
  "service.stopped": "stopped an app",
  "service.settings_changed": "changed an app's settings",
};

export function ActivitySettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  return (
    <SettingsPage title="Activity" description="Who did what in this workspace, newest first.">
      {can("VIEW_AUDIT_LOG") ? (
        <ActivityList connectionId={connectionId} />
      ) : (
        <Alert>You don't have permission to see the activity log.</Alert>
      )}
    </SettingsPage>
  );
}

function ActivityList({ connectionId }: { connectionId: string }) {
  const members = useRemote(membersAtom(connectionId));
  const events = useRemote(auditAtom(connectionId));
  const who = (id: string | null) => members.find((m) => m.id === id)?.displayName ?? "Someone";
  return (
    <SettingsSection>
      {events.map((e) => (
        <div key={e.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
          <span className="min-w-0 truncate">
            <span className="font-medium">{who(e.actorUserId)}</span>{" "}
            <span className="text-muted-foreground">{LABELS[e.action] ?? e.action}</span>
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {new Date(e.at).toLocaleString()}
          </span>
        </div>
      ))}
      {events.length === 0 && (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing yet.</p>
      )}
    </SettingsSection>
  );
}
