import { Atom } from "effect/reactivity";
import { daemon } from "../../lib/broker/atoms";
import { idlePoll } from "../../lib/state/live";
import { remote } from "../../lib/state/remote";

/** Workspace data, one atom per connection (ADR-0035). Refreshed after changes the user makes. */
export const meAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).auth.whoami(), {
    label: `me:${connectionId}`,
    refreshMs: 60_000,
  }),
);

export const rolesAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).roles.list(), { label: `roles:${connectionId}` }),
);

export const membersAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).members.list(), {
    label: `members:${connectionId}`,
  }),
);

/** Invites not yet used, revoked or expired. Changes come as events; the poll catches expiry. */
export const invitesAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).invites.list(), {
    label: `invites:${connectionId}`,
    refreshMs: () => idlePoll(connectionId, 10_000),
  }),
);

/** Devices: everyone's when `all` (member managers), otherwise just mine. */
export const devicesAtom = Atom.family((key: `${string}:${"all" | "mine"}`) => {
  const [connectionId, scope] = key.split(":") as [string, "all" | "mine"];
  return remote(async () => (await daemon(connectionId)).devices.list({ all: scope === "all" }), {
    label: `devices:${key}`,
  });
});

/** Tools and features on the daemon's computer (10-toolchain): what can run there, and fixes. */
export const toolchainAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).toolchain.get(), {
    label: `toolchain:${connectionId}`,
    refreshMs: 60_000,
  }),
);

export const auditAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).audit.list({ limit: 100 }), {
    label: `audit:${connectionId}`,
    refreshMs: 15_000,
  }),
);
