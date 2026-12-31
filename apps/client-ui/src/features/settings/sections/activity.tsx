import { Alert, SettingsSection } from "../../../components/ui";
import { useRemote } from "../../../lib/state/remote";
import { auditAtom, membersAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-dialog";

/** Plain-language labels for audit actions. */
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
  "service.updated": "changed an app's settings",
  "service.database_connected": "connected a database to an app",
  "project.updated": "changed an app's name or look",
  "category.created": "created a group",
  "category.updated": "changed a group",
  "category.deleted": "deleted a group",
  "terminal.command": "ran a command",
  "files.created": "created a file",
  "files.saved": "saved a file",
  "files.renamed": "renamed a file",
  "files.deleted": "deleted a file",
  "git.init": "started a Git repository",
  "git.cloned": "cloned a Git repository",
  "git.branch_deleted": "deleted a branch",
  "git.tag_created": "created a tag",
  "git.tag_deleted": "deleted a tag",
  "git.stash_applied": "applied a stash",
  "git.stash_popped": "restored a stash",
  "git.stash_dropped": "dropped a stash",
  "tunnel.started": "put an app online",
  "tunnel.stopped": "took an app offline",
  "tunnel.removed": "removed an app's tunnel",
  "remote_tunnel.started": "started the workspace's tunnel",
  "remote_tunnel.stopped": "stopped the workspace's tunnel",
  "remote_tunnel.removed": "removed the workspace's tunnel",
  "remote_subdomains.updated": "changed the workspace's domain",
  "remote_access.updated": "changed remote access",
  "automation.git_deployed": "deployed new commits",
  "automation.git_pending": "found new commits",
  "automation.git_blocked": "couldn't deploy new commits",
  "automation.schedule_ran": "redeployed on schedule",
  "backups.created": "made a backup",
  "backups.restored": "restored a backup",
  "backups.deleted": "deleted a backup",
  "backups.settings_changed": "changed backup settings",
  "backups.passphrase_changed": "changed the backup passphrase",
  "device.signed_in_locally": "signed in on the engine's computer",
};

/** An action newer than this app, readable at least: `domain.added` → "domain added". */
const label = (action: string) => LABELS[action] ?? action.replaceAll(/[._]/g, " ");

export function ActivitySettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  return (
    <SettingsPage>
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
    <SettingsSection data-setting="activity">
      {events.map((e) => (
        <div
          key={e.id}
          className="flex items-center justify-between gap-3 px-4 phone:flex-col phone:items-start phone:gap-0.5 phone:px-0 py-2.5 text-sm"
        >
          <span className="min-w-0 truncate phone:max-w-full">
            <span className="font-medium">{who(e.actorUserId)}</span>{" "}
            <span className="text-muted-foreground">{label(e.action)}</span>
          </span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {new Date(e.at).toLocaleString()}
          </span>
        </div>
      ))}
      {events.length === 0 && (
        <p className="px-4 phone:px-0 py-6 text-center text-sm text-muted-foreground">
          Nothing yet.
        </p>
      )}
    </SettingsSection>
  );
}
