import { Permission, parsePermissions, type PermissionName } from "@selfhost/contracts";
import { useRemote } from "../../lib/state/remote";
import { meAtom } from "./atoms";

/** The signed-in member on one workspace, with a permission check for UI hints (ADR-0009). */
export function useMe(connectionId: string) {
  const me = useRemote(meAtom(connectionId));
  const bits = parsePermissions(me.permissions);
  // The daemon still enforces every rule; this only hides actions that would be refused.
  const can = (name: PermissionName) => (bits & Permission[name]) === Permission[name];
  return { me, can };
}
