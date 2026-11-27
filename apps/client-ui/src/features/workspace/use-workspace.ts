import { Permission, parsePermissions, type PermissionName } from "@selfhost/contracts";
import { useSuspenseQuery } from "@tanstack/react-query";
import { keys, useDaemon } from "../../lib/broker/hooks";

/** The signed-in member on one workspace, with a permission check for UI hints (ADR-0009). */
export function useMe(connectionId: string) {
  const daemon = useDaemon(connectionId);
  const { data: me } = useSuspenseQuery({
    queryKey: keys.daemon(connectionId, "me"),
    queryFn: () => daemon.auth.whoami(),
  });
  const bits = parsePermissions(me.permissions);
  // The daemon still enforces every rule; this only hides actions that would be refused.
  const can = (name: PermissionName) => (bits & Permission[name]) === Permission[name];
  return { me, can };
}

export function useRoles(connectionId: string) {
  const daemon = useDaemon(connectionId);
  return useSuspenseQuery({
    queryKey: keys.daemon(connectionId, "roles"),
    queryFn: () => daemon.roles.list(),
  }).data;
}
