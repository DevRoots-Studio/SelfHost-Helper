import { Checkbox } from "@base-ui/react/checkbox";
import { CheckIcon, CopyIcon, UserMinusIcon } from "lucide-react";
import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  SettingsRow,
  SettingsSection,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { auditAtom, membersAtom, rolesAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-layout";

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

export function MembersSettings({ connectionId }: { connectionId: string }) {
  const members = useRemote(membersAtom(connectionId));
  const roles = useRemote(rolesAtom(connectionId));
  const { me, can } = useMe(connectionId);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const remove = useAction(async (userId: string) => {
    await (await daemon(connectionId)).members.remove({ userId });
    refresh(membersAtom(connectionId), auditAtom(connectionId));
    setRemoving(null);
  });
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? "Unknown role";

  return (
    <SettingsPage title="Members" description="People who can use this workspace.">
      <SettingsSection>
        {members.map((m) => (
          <SettingsRow
            key={m.id}
            title={
              <span className="flex items-center gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-full bg-accent text-xs font-semibold text-muted-foreground">
                  {initials(m.displayName)}
                </span>
                {m.displayName}
                {m.id === me.userId && <Badge variant="outline">You</Badge>}
              </span>
            }
            control={
              <>
                {m.isOwner ? (
                  <Badge variant="info">Owner</Badge>
                ) : (
                  m.roleIds.map((id) => <Badge key={id}>{roleName(id)}</Badge>)
                )}
                {can("MANAGE_MEMBERS") && !m.isOwner && m.id !== me.userId && (
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={`Remove ${m.displayName}`}
                    onClick={() => setRemoving({ id: m.id, name: m.displayName })}
                  >
                    <UserMinusIcon />
                  </Button>
                )}
              </>
            }
          />
        ))}
      </SettingsSection>
      {can("MANAGE_MEMBERS") && <InviteSection connectionId={connectionId} />}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.name ?? ""}?`}
        description="They lose access right away and their devices are signed out."
        confirmLabel={remove.pending ? "Removing…" : "Remove"}
        pending={remove.pending}
        error={remove.error}
        onConfirm={() => removing && void remove.run(removing.id)}
      />
    </SettingsPage>
  );
}

function InviteSection({ connectionId }: { connectionId: string }) {
  const roles = useRemote(rolesAtom(connectionId));
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [code, setCode] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const create = useAction(async () => {
    const invite = await (
      await daemon(connectionId)
    ).invites.create({ roleIds, expiresInHours: 72 });
    setCode(invite.code);
    setCopied(false);
    refresh(auditAtom(connectionId));
  });

  return (
    <SettingsSection
      title="Invite someone"
      description="They enter the code in their SelfHost Helper app. It works once and expires in 3 days."
    >
      <SettingsRow title="Roles they get" description="You can change these later.">
        <div className="flex flex-wrap gap-2">
          {roles.map((r) => {
            const checked = roleIds.includes(r.id);
            return (
              <label
                key={r.id}
                className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-sm transition-colors has-data-checked:border-primary/40 has-data-checked:bg-primary/6"
              >
                <Checkbox.Root
                  checked={checked}
                  onCheckedChange={(on) =>
                    setRoleIds(on ? [...roleIds, r.id] : roleIds.filter((x) => x !== r.id))
                  }
                  className="flex size-4 items-center justify-center rounded-[4px] border border-input bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring data-checked:border-primary data-checked:bg-primary"
                >
                  <Checkbox.Indicator className="text-primary-foreground">
                    <CheckIcon className="size-3" />
                  </Checkbox.Indicator>
                </Checkbox.Root>
                <span
                  className="size-2 rounded-full"
                  style={{ backgroundColor: r.color ?? "#94a3b8" }}
                />
                {r.name}
              </label>
            );
          })}
        </div>
      </SettingsRow>
      <div className="flex flex-col gap-3 px-4 py-3.5">
        {create.error && <Alert tone="error">{create.error}</Alert>}
        {code && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-success/24 bg-success/6 px-3 py-2.5">
            <div className="flex flex-col gap-0.5">
              <code className="font-mono text-base font-semibold tracking-wider">{code}</code>
              <span className="text-xs text-muted-foreground">
                Share it privately. It won't be shown again.
              </span>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void navigator.clipboard.writeText(code);
                setCopied(true);
              }}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        )}
        <Button
          className="self-start"
          size="sm"
          onClick={() => void create.run()}
          disabled={create.pending}
        >
          {create.pending ? "Creating…" : "Create invite code"}
        </Button>
      </div>
    </SettingsSection>
  );
}
