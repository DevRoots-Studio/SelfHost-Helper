import { Atom } from "effect/reactivity";
import { daemon } from "../../../../lib/broker/atoms";
import { remote } from "../../../../lib/state/remote";

/** `${connectionId}:${serviceId}` */
type Key = `${string}:${string}`;
const split = (key: string) => key.split(":") as [string, string];

/**
 * What changed; polled while the Git tab is open, so edits made elsewhere (an editor, a
 * terminal) show up. No events exist for those, so this stays quick even while events flow.
 */
export const gitStatusAtom = Atom.family((key: Key) => {
  const [connectionId, id] = split(key);
  return remote(async () => (await daemon(connectionId)).git.status({ id }), {
    label: `git-status:${key}`,
    refreshMs: 3000,
  });
});

export const gitBranchesAtom = Atom.family((key: Key) => {
  const [connectionId, id] = split(key);
  return remote(async () => (await daemon(connectionId)).git.branches({ id }), {
    label: `git-branches:${key}`,
  });
});

export const gitLogAtom = Atom.family((key: `${Key}:${number}`) => {
  const [connectionId, id, limit] = key.split(":") as [string, string, string];
  return remote(async () => (await daemon(connectionId)).git.log({ id, limit: Number(limit) }), {
    label: `git-log:${key}`,
  });
});

/** `${connectionId}:${serviceId}:${"staged" | "work"}:${path}` (the path may contain colons). */
export const gitDiffAtom = Atom.family((key: string) => {
  const [connectionId, id, side] = key.split(":") as [string, string, string];
  const path = key.split(":").slice(3).join(":");
  return remote(
    async () => (await daemon(connectionId)).git.diff({ id, path, staged: side === "staged" }),
    { label: `git-diff:${key}`, refreshMs: 4000 },
  );
});

export const gitStashesAtom = Atom.family((key: Key) => {
  const [connectionId, id] = split(key);
  return remote(async () => (await daemon(connectionId)).git.stashes({ id }), {
    label: `git-stashes:${key}`,
  });
});

/** `${connectionId}:${serviceId}:${stash commit}` */
export const gitStashDiffAtom = Atom.family((key: `${Key}:${string}`) => {
  const [connectionId, id, hash] = key.split(":") as [string, string, string];
  return remote(async () => (await daemon(connectionId)).git.stashDiff({ id, hash }), {
    label: `git-stash-diff:${key}`,
  });
});

export const gitTagsAtom = Atom.family((key: Key) => {
  const [connectionId, id] = split(key);
  return remote(async () => (await daemon(connectionId)).git.tags({ id }), {
    label: `git-tags:${key}`,
  });
});
