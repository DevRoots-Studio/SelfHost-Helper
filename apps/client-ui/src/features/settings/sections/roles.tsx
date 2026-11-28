import { parsePermissions, permissionNames } from "@selfhost/contracts";
import { Badge, SettingsRow, SettingsSection } from "../../../components/ui";
import { useRemote } from "../../../lib/state/remote";
import { rolesAtom } from "../../workspace/atoms";
import { SettingsPage } from "../settings-layout";

/** Roles, most senior first. Editing (with the permission picker) comes later. */
export function RolesSettings({ connectionId }: { connectionId: string }) {
  const roles = useRemote(rolesAtom(connectionId));
  return (
    <SettingsPage
      title="Roles"
      description="What each role lets people do. Higher roles come first."
    >
      <SettingsSection>
        {roles.map((role) => {
          const names = permissionNames(parsePermissions(role.permissions));
          return (
            <SettingsRow
              key={role.id}
              title={
                <span className="flex items-center gap-2">
                  <span
                    className="size-2.5 rounded-full"
                    style={{ backgroundColor: role.color ?? "#94a3b8" }}
                  />
                  {role.name}
                </span>
              }
              control={
                <Badge variant={names.includes("ADMINISTRATOR") ? "info" : "outline"}>
                  {names.includes("ADMINISTRATOR")
                    ? "Everything"
                    : `${names.length} permission${names.length === 1 ? "" : "s"}`}
                </Badge>
              }
            />
          );
        })}
      </SettingsSection>
    </SettingsPage>
  );
}
