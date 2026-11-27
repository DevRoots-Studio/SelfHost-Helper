import { permissionNames, parsePermissions } from "@selfhost/contracts";
import { Card } from "../../components/ui";
import { useRoles } from "./use-workspace";

/** Roles, most senior first. Editing (with the permission picker) comes with workspace settings. */
export function RolesPanel({ connectionId }: { connectionId: string }) {
  const roles = useRoles(connectionId);
  return (
    <Card title="Roles">
      <ul className="flex flex-col divide-y divide-neutral-200 dark:divide-neutral-800">
        {roles.map((role) => {
          const names = permissionNames(parsePermissions(role.permissions));
          return (
            <li key={role.id} className="flex items-start gap-3 py-2">
              <span
                className="mt-1.5 size-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: role.color ?? "#94a3b8" }}
              />
              <div>
                <div className="font-medium">{role.name}</div>
                <div className="text-xs text-neutral-500">
                  {names.includes("ADMINISTRATOR")
                    ? "Everything"
                    : `${names.length} permission${names.length === 1 ? "" : "s"}`}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
