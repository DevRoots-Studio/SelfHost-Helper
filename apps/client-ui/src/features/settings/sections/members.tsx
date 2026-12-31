import { Checkbox } from "@base-ui/react/checkbox";
import type { Invite, Member, Role } from "@selfhost/contracts";
import { CheckIcon, ChevronDownIcon, CopyIcon, MailIcon, UserMinusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Input,
  Menu,
  MenuItem,
  MenuLabel,
  MenuPopup,
  MenuTrigger,
  SettingsRow,
  SettingsSection,
  SwapLabel,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { relativeTime } from "../../../lib/relative-time";
import { useAction } from "../../../lib/state/use-action";
import { auditAtom, invitesAtom, membersAtom, rolesAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { openSettings } from "../settings-state";
import { SettingsPage } from "../settings-dialog";
import { RoleIcon } from "./roles";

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
  // The invite just made, shown once; revoking it takes it off the screen too.
  const [shown, setShown] = useState<ShownInvite | null>(null);
  const remove = useAction(async (userId: string) => {
    await (await daemon(connectionId)).members.remove({ userId });
    refresh(membersAtom(connectionId), auditAtom(connectionId));
    setRemoving(null);
  });

  return (
    <SettingsPage>
      <SettingsSection data-setting="members">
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
                ) : can("MANAGE_MEMBERS") && m.id !== me.userId ? (
                  <MemberRoles connectionId={connectionId} member={m} roles={roles} />
                ) : (
                  <RoleChips roles={roles.filter((r) => m.roleIds.includes(r.id))} />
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
      {can("MANAGE_MEMBERS") && (
        <InviteSection connectionId={connectionId} invite={shown} onCreated={setShown} />
      )}
      {can("MANAGE_MEMBERS") && (
        <PendingInvites
          connectionId={connectionId}
          onRevoked={(id) => setShown((current) => (current?.id === id ? null : current))}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Remove ${removing?.name ?? ""}?`}
        description="They lose access right away and their devices are signed out."
        confirmLabel="Remove"
        pendingLabel="Removing…"
        pending={remove.pending}
        error={remove.error}
        onConfirm={() => removing && void remove.run(removing.id)}
      />
    </SettingsPage>
  );
}

function RoleChips({ roles }: { roles: readonly Role[] }) {
  if (roles.length === 0) return <span className="text-xs text-muted-foreground">No roles</span>;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {roles.map((r) => (
        <span
          key={r.id}
          className="inline-flex h-6 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-xs font-medium"
        >
          <RoleIcon role={r} className="size-3.5" />
          {r.name}
        </span>
      ))}
    </span>
  );
}

/** Pick a member's roles from a menu. */
function MemberRoles({
  connectionId,
  member,
  roles,
}: {
  connectionId: string;
  member: Member;
  roles: readonly Role[];
}) {
  const save = useAction(async (roleIds: string[]) => {
    await (await daemon(connectionId)).members.setRoles({ userId: member.id, roleIds });
    refresh(membersAtom(connectionId), auditAtom(connectionId));
  });
  const toggle = (id: string) =>
    void save.run(
      member.roleIds.includes(id)
        ? member.roleIds.filter((r) => r !== id)
        : [...member.roleIds, id],
    );
  return (
    <Menu>
      <MenuTrigger
        disabled={save.pending}
        className="flex cursor-pointer items-center gap-1 rounded-md outline-none touch:min-h-10 focus-visible:ring-2 focus-visible:ring-ring"
        title={save.error ?? "Change roles"}
      >
        <RoleChips roles={roles.filter((r) => member.roleIds.includes(r.id))} />
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </MenuTrigger>
      <MenuPopup align="end" className="w-52">
        <MenuLabel>Roles</MenuLabel>
        {roles.map((r) => (
          <MenuItem key={r.id} closeOnClick={false} onClick={() => toggle(r.id)}>
            <RoleIcon role={r} />
            <span className="flex-1">{r.name}</span>
            {member.roleIds.includes(r.id) && <CheckIcon className="text-foreground" />}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

interface ShownInvite {
  id: string;
  code: string;
  link: string | null;
  webLink: string | null;
  transport: "tunnel" | "direct" | null;
}

function InviteSection({
  connectionId,
  invite,
  onCreated,
}: {
  connectionId: string;
  invite: ShownInvite | null;
  onCreated(invite: ShownInvite): void;
}) {
  const roles = useRemote(rolesAtom(connectionId));
  const { can } = useMe(connectionId);
  // The lowest role to start with: an invite without any role lets someone in to see nothing.
  const [roleIds, setRoleIds] = useState<string[]>(() => {
    const lowest = [...roles].sort((x, y) => x.position - y.position)[0];
    return lowest ? [lowest.id] : [];
  });
  const [address, setAddress] = useState("");
  const create = useAction(async () => {
    const created = await (
      await daemon(connectionId)
    ).invites.create({
      roleIds,
      expiresInHours: 72,
      ...(address.trim() && { address: address.trim() }),
    });
    onCreated({
      id: created.id,
      code: created.code,
      link: created.link,
      webLink: created.webLink,
      transport: created.transport,
    });
    refresh(auditAtom(connectionId), invitesAtom(connectionId));
  });

  return (
    <SettingsSection
      data-setting="invite"
      title="Invite someone"
      description="Send them the link: it opens this workspace in their SelfHost Helper app. It works once and expires in 3 days."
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
                <RoleIcon role={r} className="size-3.5" />
                {r.name}
              </label>
            );
          })}
        </div>
      </SettingsRow>
      <SettingsRow
        data-setting="invite-address"
        title="Address override"
        description="Optional. Leave empty to use your online Cloudflare tunnel (works from anywhere), or the engine's direct address when no tunnel is running."
        control={
          <Input
            aria-label="Address they connect to"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="api.example.com:7443"
            className="w-60 font-mono"
            spellCheck={false}
          />
        }
      />
      <div className="flex flex-col gap-3 px-4 phone:px-0 py-3.5">
        {create.error && <Alert tone="error">{create.error}</Alert>}
        {invite?.webLink && (
          <Secret
            label="Shareable invite link (works from any network)"
            value={invite.webLink}
            hint="Clickable in chat and email. Opens SelfHost Helper or shows CLI and download instructions. Won't be shown again."
          />
        )}
        {invite?.link && (
          <Secret
            label={invite.webLink ? "Direct app link (selfhost://)" : "Invite link"}
            value={invite.link}
            hint={
              invite.transport === "tunnel"
                ? "Opens directly in SelfHost Helper or selfhost join, over your Cloudflare tunnel."
                : "Share it privately: anyone on a network that can reach the engine can join. Won't be shown again."
            }
          />
        )}
        {invite?.transport === "direct" && (
          <Alert
            tone="warning"
            action={
              can("MANAGE_WORKSPACE") ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openSettings("remote-access", "remote-tunnel")}
                >
                  Set up tunnel
                </Button>
              ) : undefined
            }
          >
            This link uses a direct address and won&apos;t work from another network behind NAT.
            Turn on a Cloudflare tunnel in Remote access to invite people from anywhere.
          </Alert>
        )}
        {invite && !invite.link && (
          <>
            <Secret
              label="Invite code"
              value={invite.code}
              hint="Works only on the engine's computer (e.g. with the selfhost command). It won't be shown again."
            />
            <Alert
              tone="info"
              action={
                can("MANAGE_WORKSPACE") ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openSettings("remote-access", "remote-tunnel")}
                  >
                    Remote access
                  </Button>
                ) : undefined
              }
            >
              To invite someone on another computer or another network, turn on a Cloudflare tunnel
              or direct remote access first.
            </Alert>
          </>
        )}
        <Button
          className="self-start"
          size="sm"
          onClick={() => void create.run()}
          disabled={create.pending}
        >
          <SwapLabel
            show={create.pending ? "Creating…" : invite ? "Create another invite" : "Create invite"}
            all={["Create invite", "Create another invite", "Creating…"]}
          />
        </Button>
      </div>
    </SettingsSection>
  );
}

/**
 * Invites not used yet: who made them, the roles they give and when they run out, with a way to
 * take one back before anyone uses it. The link itself is never shown again (only its hash is
 * kept), so a lost link is revoked and a new one made.
 */
function PendingInvites({
  connectionId,
  onRevoked,
}: {
  connectionId: string;
  onRevoked(id: string): void;
}) {
  const invites = useRemote(invitesAtom(connectionId));
  const members = useRemote(membersAtom(connectionId));
  const roles = useRemote(rolesAtom(connectionId));
  const { me } = useMe(connectionId);
  const [revoking, setRevoking] = useState<Invite | null>(null);
  const revoke = useAction(async (id: string) => {
    try {
      await (await daemon(connectionId)).invites.revoke({ id });
    } catch (error) {
      // Used or expired meanwhile: it's gone either way, so the list just catches up.
      if ((error as { code?: unknown }).code !== "NOT_FOUND") throw error;
    }
    refresh(invitesAtom(connectionId), auditAtom(connectionId), membersAtom(connectionId));
    onRevoked(id);
    setRevoking(null);
  });
  const madeBy = (invite: Invite) =>
    invite.createdByUserId === me.userId
      ? "you"
      : (members.find((m) => m.id === invite.createdByUserId)?.displayName ?? "a former member");

  return (
    <SettingsSection
      data-setting="pending-invites"
      title="Pending invites"
      description="Invites nobody has used yet. Revoke one if the link went to the wrong person or got lost."
    >
      {invites.length === 0 ? (
        <p className="px-4 phone:px-0 py-3.5 text-sm text-muted-foreground">No pending invites.</p>
      ) : (
        [...invites]
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((invite) => (
            <SettingsRow
              key={invite.id}
              data-invite={invite.id}
              title={
                <span className="flex items-center gap-2.5">
                  <span className="flex size-7 items-center justify-center rounded-full bg-accent text-muted-foreground">
                    <MailIcon className="size-3.5" />
                  </span>
                  <RoleChips roles={roles.filter((r) => invite.roleIds.includes(r.id))} />
                </span>
              }
              description={
                <span title={new Date(invite.expiresAt).toLocaleString()}>
                  Made by {madeBy(invite)} {relativeTime(invite.createdAt)} · expires{" "}
                  {relativeTime(invite.expiresAt)}
                </span>
              }
              control={
                <Button
                  variant="ghost-muted"
                  size="sm"
                  className="phone:-me-1 phone:px-2"
                  aria-label="Revoke this invite"
                  onClick={() => setRevoking(invite)}
                >
                  <XIcon />
                  Revoke
                </Button>
              }
            />
          ))
      )}
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke this invite?"
        description="Its link stops working right away. Anyone who already joined with it stays a member."
        confirmLabel="Revoke"
        pendingLabel="Revoking…"
        pending={revoke.pending}
        error={revoke.error}
        onConfirm={() => revoking && void revoke.run(revoking.id)}
      />
    </SettingsSection>
  );
}

/** A one-time value to copy and pass on (an invite link or code). */
function Secret({ label, value, hint }: { label: string; value: string; hint: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center phone:flex-col phone:items-stretch justify-between gap-3 rounded-lg border border-success/24 bg-success/6 px-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <code className="font-mono text-sm font-semibold break-all">{value}</code>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="shrink-0"
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setCopied(true);
        }}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
        <SwapLabel show={copied ? "Copied" : "Copy"} all={["Copy", "Copied"]} />
      </Button>
    </div>
  );
}
