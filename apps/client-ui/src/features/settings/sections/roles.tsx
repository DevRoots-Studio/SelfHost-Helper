import {
  ALL_PERMISSIONS,
  Permission,
  hasAll,
  parsePermissions,
  permissionNames,
  serializePermissions,
  type PermissionName,
  type Role,
} from "@selfhost/contracts";
import { PlusIcon, ShieldAlertIcon, ShieldCheckIcon, ShieldIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  ColorPicker,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  SettingsRow,
  SettingsSection,
  SwapLabel,
  Switch,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { isMobileApp } from "../../../lib/device/phone";
import { auditAtom, membersAtom, rolesAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { PERMISSION_GROUPS, ROLE_COLORS, isDangerous } from "../permission-labels";
import { SettingsPage } from "../settings-dialog";

/** A role's icon in its color: a shield, filled with a check for administrators. */
export function RoleIcon({
  role,
  className = "size-4",
}: {
  role: Pick<Role, "color" | "permissions">;
  className?: string;
}) {
  const admin = hasAll(parsePermissions(role.permissions), Permission.ADMINISTRATOR);
  const Icon = admin ? ShieldCheckIcon : ShieldIcon;
  return (
    <Icon
      aria-hidden
      className={`${className} shrink-0`}
      style={{ color: role.color ?? "var(--muted-foreground)" }}
    />
  );
}

type Editing = { mode: "new" } | { mode: "edit"; role: Role };

export function RolesSettings({ connectionId }: { connectionId: string }) {
  const roles = useRemote(rolesAtom(connectionId));
  const members = useRemote(membersAtom(connectionId));
  const { can } = useMe(connectionId);
  const manage = can("MANAGE_ROLES");
  const [editing, setEditing] = useState<Editing | null>(null);

  return (
    <SettingsPage>
      <SettingsSection data-setting="roles">
        {roles.map((role) => {
          const names = permissionNames(parsePermissions(role.permissions));
          const count = members.filter((m) => m.roleIds.includes(role.id)).length;
          const admin = names.includes("ADMINISTRATOR");
          const allowed = admin
            ? "Everything"
            : `${names.length} permission${names.length === 1 ? "" : "s"}`;
          return (
            <SettingsRow
              key={role.id}
              title={
                <span className="flex items-center gap-2.5">
                  <RoleIcon role={role} />
                  {role.name}
                </span>
              }
              description={
                <>
                  {count} member{count === 1 ? "" : "s"}
                  <span className="hidden phone:inline"> · {allowed}</span>
                </>
              }
              control={
                <>
                  <Badge variant={admin ? "info" : "outline"} className="phone:hidden">
                    {allowed}
                  </Badge>
                  {manage && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setEditing({ mode: "edit", role })}
                    >
                      Edit
                    </Button>
                  )}
                </>
              }
            />
          );
        })}
      </SettingsSection>
      {manage && (
        <Button
          data-setting="new-role"
          variant="outline"
          className="self-start"
          onClick={() => setEditing({ mode: "new" })}
        >
          <PlusIcon />
          Create a role
        </Button>
      )}
      {editing && (
        <RoleEditor
          key={editing.mode === "edit" ? editing.role.id : "new"}
          connectionId={connectionId}
          editing={editing}
          lowestPosition={Math.min(...roles.map((r) => r.position), 1000)}
          onClose={() => setEditing(null)}
        />
      )}
    </SettingsPage>
  );
}

function RoleEditor({
  connectionId,
  editing,
  lowestPosition,
  onClose,
}: {
  connectionId: string;
  editing: Editing;
  lowestPosition: number;
  onClose(): void;
}) {
  const role = editing.mode === "edit" ? editing.role : undefined;
  const [name, setName] = useState(role?.name ?? "");
  const [color, setColor] = useState<string | null>(role?.color ?? ROLE_COLORS[8].value);
  const [bits, setBits] = useState<bigint>(() =>
    role ? parsePermissions(role.permissions) : Permission.VIEW_WORKSPACE | Permission.PROJECT_VIEW,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const admin = hasAll(bits, Permission.ADMINISTRATOR);
  const changed = () =>
    refresh(rolesAtom(connectionId), membersAtom(connectionId), auditAtom(connectionId));

  const save = useAction(async () => {
    const client = await daemon(connectionId);
    const fields = {
      name: name.trim(),
      color,
      permissions: serializePermissions(bits & ALL_PERMISSIONS),
    };
    if (role) await client.roles.update({ id: role.id, ...fields });
    else await client.roles.create({ ...fields, position: Math.max(0, lowestPosition - 1) });
    changed();
    onClose();
  });
  const remove = useAction(async () => {
    if (!role) return;
    await (await daemon(connectionId)).roles.delete({ id: role.id });
    changed();
    onClose();
  });
  const toggle = (permission: PermissionName, on: boolean) =>
    setBits(on ? bits | Permission[permission] : bits & ~Permission[permission]);

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={role ? `Edit ${role.name}` : "Create a role"}
      description="Members get everything their roles allow."
      className="max-w-2xl"
      footer={
        <>
          {role && (
            <Button
              variant="destructive-outline"
              className="me-auto phone:flex-none!"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2Icon />
              <span className="phone:sr-only">Delete</span>
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!name.trim() || save.pending} onClick={() => void save.run()}>
            <SwapLabel
              show={save.pending ? "Saving…" : role ? "Save" : "Create role"}
              all={["Create role", "Save", "Saving…"]}
            />
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-end gap-3">
          <RoleIcon
            role={{ color, permissions: serializePermissions(bits) }}
            className="mb-2 size-6"
          />
          <Field label="Name" className="flex-1">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={50}
              // Over a role that has a name, a phone's keyboard would only cover the rest.
              autoFocus={!role || !isMobileApp()}
              placeholder="e.g. Designer"
            />
          </Field>
        </div>
        <Field label="Color">
          <ColorPicker allowNone={false} colors={ROLE_COLORS} value={color} onChange={setColor} />
        </Field>
        {save.error && <Alert tone="error">{save.error}</Alert>}
        <div className="flex flex-col gap-4">
          {PERMISSION_GROUPS.map((group) => (
            <section key={group.title} className="flex flex-col gap-1.5">
              <h3 className="px-1 text-xs font-medium text-muted-foreground">{group.title}</h3>
              <div className="rounded-xl border border-border/60 *:not-first:border-t *:not-first:border-border/50">
                {group.items.map((item) => {
                  const implied = admin && item.name !== "ADMINISTRATOR";
                  return (
                    <label
                      key={item.name}
                      className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5"
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="flex items-center gap-1.5 text-sm font-medium">
                          {item.label}
                          {isDangerous(item.name) && (
                            <ShieldAlertIcon
                              className="size-3.5 text-warning-foreground"
                              aria-label="Powerful"
                            />
                          )}
                        </span>
                        <span className="text-xs text-muted-foreground">{item.description}</span>
                      </span>
                      <Switch
                        checked={implied || hasAll(bits, Permission[item.name])}
                        disabled={implied}
                        onCheckedChange={(on) => toggle(item.name, on)}
                      />
                    </label>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${role?.name ?? "role"}?`}
        description="Members keep their other roles. This can't be undone."
        confirmLabel="Delete role"
        pendingLabel="Deleting…"
        pending={remove.pending}
        error={remove.error}
        onConfirm={() => void remove.run()}
      />
    </Dialog>
  );
}
