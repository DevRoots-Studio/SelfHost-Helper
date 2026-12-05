import { z } from "zod";
import { base } from "../meta.js";

/**
 * Git for an app's folder (16-v0-feature-parity "Git", ADR-0042): what changed, staging,
 * commits, branches, history and syncing with remotes, plus cloning a repository to add as an
 * app. Runs the computer's own Git; credentials come from its usual helpers and are never asked
 * for interactively.
 */

const Id = z.string().min(1).max(64);

/** A path in the repository, "/"-separated and relative to its root. */
const RepoPath = z
  .string()
  .min(1)
  .max(1000)
  .refine((p) => !p.startsWith("/") && !/^[a-zA-Z]:/.test(p) && !p.split("/").includes(".."), {
    message: "Path must stay inside the repository",
  });

const Paths = z.array(RepoPath).max(2000);

/** A boolean that also arrives as "true"/"false" in a GET query. */
const QueryBool = z.preprocess(
  (v) => (v === "true" ? true : v === "false" ? false : v),
  z.boolean(),
);

/** What happened to a file, on one side (staged, or in the working folder). */
export const GitChangeSchema = z.enum([
  "added",
  "modified",
  "deleted",
  "renamed",
  "copied",
  "typechange",
  "untracked",
]);
export type GitChange = z.infer<typeof GitChangeSchema>;

export const GitFileSchema = z.object({
  path: z.string(),
  /** The old path of a rename or copy. */
  from: z.string().optional(),
  /** Change in the index (staged), or null. */
  staged: GitChangeSchema.nullable(),
  /** Change in the working folder (not staged yet), or null. */
  unstaged: GitChangeSchema.nullable(),
  /** Both sides changed it in a merge, rebase or cherry-pick that stopped. */
  conflicted: z.boolean(),
});
export type GitFile = z.infer<typeof GitFileSchema>;

export const GitStatusSchema = z.object({
  /** Git is installed on the engine's computer. */
  available: z.boolean(),
  /** The app's folder is in a Git repository. */
  repo: z.boolean(),
  /** The app's folder inside the repository ("" when it's the root). */
  appPath: z.string(),
  /** The current branch; null when HEAD is detached. */
  branch: z.string().nullable(),
  /** Short hash of HEAD; null before the first commit. */
  head: z.string().nullable(),
  upstream: z.string().nullable(),
  ahead: z.number().int(),
  behind: z.number().int(),
  files: z.array(GitFileSchema),
  /** An operation that stopped part way, usually on conflicts. */
  operation: z.enum(["merge", "rebase", "cherry-pick", "revert"]).nullable(),
  /** Who commits are made as (Git's user.name and user.email), when set. */
  identity: z.object({ name: z.string(), email: z.string() }).nullable(),
  remotes: z.array(z.object({ name: z.string(), url: z.string() })),
});
export type GitStatus = z.infer<typeof GitStatusSchema>;

export const GitDiffSchema = z.object({
  path: z.string(),
  /** Unified diff text ("" when there's nothing to show). */
  diff: z.string(),
  binary: z.boolean(),
  /** Cut short: the diff was too large to show whole. */
  truncated: z.boolean(),
});
export type GitDiff = z.infer<typeof GitDiffSchema>;

export const GitCommitSchema = z.object({
  hash: z.string(),
  short: z.string(),
  subject: z.string(),
  author: z.string(),
  email: z.string(),
  /** Author time, ms since the epoch. */
  at: z.number().int(),
  /** Branch and tag names pointing at it (`HEAD -> main`, `origin/main`, `tag: v1`). */
  refs: z.array(z.string()),
});
export type GitCommit = z.infer<typeof GitCommitSchema>;

export const GitBranchesSchema = z.object({
  current: z.string().nullable(),
  local: z.array(
    z.object({
      name: z.string(),
      upstream: z.string().nullable(),
      ahead: z.number().int(),
      behind: z.number().int(),
      /** Last commit time, ms. */
      at: z.number().int(),
    }),
  ),
  /** Remote branches (`origin/feature`), without `origin/HEAD`. */
  remote: z.array(z.string()),
});
export type GitBranches = z.infer<typeof GitBranchesSchema>;

export const GitStashSchema = z.object({
  /** The stash commit; names a stash for apply, pop and drop even if the list changes. */
  hash: z.string(),
  /** Position in the stash list, newest first (`stash@{0}`). */
  index: z.number().int(),
  /** The message given, or Git's "WIP on main: abc1234 subject". */
  message: z.string(),
  /** The branch it was made on; null when HEAD was detached. */
  branch: z.string().nullable(),
  /** When it was made, ms since the epoch. */
  at: z.number().int(),
});
export type GitStash = z.infer<typeof GitStashSchema>;

export const GitTagSchema = z.object({
  name: z.string(),
  /** The commit it points to. */
  hash: z.string(),
  short: z.string(),
  /** The commit's first line. */
  subject: z.string(),
  /** Annotated tags carry a message and who made them; lightweight ones are just a name. */
  annotated: z.boolean(),
  message: z.string().nullable(),
  tagger: z.string().nullable(),
  /** When the tag was made (annotated) or its commit was (lightweight), ms. */
  at: z.number().int(),
});
export type GitTag = z.infer<typeof GitTagSchema>;

/** What a fetch, pull or push printed, for the user to read. */
const SyncResult = z.object({ output: z.string() });

const BranchName = z
  .string()
  .trim()
  .min(1)
  .max(250)
  .refine((n) => !n.startsWith("-") && !/[\s~^:?*[\\]|\.\.|@\{|\/\/|\/$|\.lock$|^\//.test(n), {
    message: "Not a valid branch name",
  });

const TagName = z
  .string()
  .trim()
  .min(1)
  .max(250)
  .refine(
    (n) => !n.startsWith("-") && !/[\s~^:?*[\\]|\.\.|@\{|\/\/|\/$|\.$|\.lock$|^\/|^@$/.test(n),
    {
      message: "Not a valid tag name",
    },
  );

const RemoteName = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][\w.-]{0,99}$/, "Not a valid remote name");

const StashHash = z.string().regex(/^[0-9a-f]{40,64}$/);

const read = {
  access: { kind: "permission", permissions: ["GIT_READ"], scope: "project" },
} as const;
const write = {
  access: { kind: "permission", permissions: ["GIT_WRITE"], scope: "project" },
} as const;

export const gitContract = {
  status: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/git" })
    .input(z.object({ id: Id }))
    .output(GitStatusSchema),
  /** One file's changes: staged ones, or those in the working folder (new files in full). */
  diff: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/git/diff" })
    .input(z.object({ id: Id, path: RepoPath, staged: QueryBool.default(false) }))
    .output(GitDiffSchema),
  log: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/git/log" })
    .input(
      z.object({
        id: Id,
        limit: z.coerce.number().int().min(1).max(200).default(50),
        skip: z.coerce.number().int().min(0).default(0),
      }),
    )
    .output(z.object({ commits: z.array(GitCommitSchema), more: z.boolean() })),
  branches: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/git/branches" })
    .input(z.object({ id: Id }))
    .output(GitBranchesSchema),
  /** Saved stashes, newest first. */
  stashes: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/git/stashes" })
    .input(z.object({ id: Id }))
    .output(z.object({ stashes: z.array(GitStashSchema) })),
  /** What one stash holds, as one unified diff (new files included). */
  stashDiff: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/git/stashes/diff" })
    .input(z.object({ id: Id, hash: StashHash }))
    .output(GitDiffSchema),
  tags: base
    .meta(read)
    .route({ method: "GET", path: "/services/{id}/git/tags" })
    .input(z.object({ id: Id }))
    .output(z.object({ tags: z.array(GitTagSchema) })),

  /** Make the app's folder a repository (on `main`). */
  init: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/init" })
    .input(z.object({ id: Id }))
    .output(GitStatusSchema),
  /** Stage files; no paths stages everything. */
  stage: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/stage" })
    .input(z.object({ id: Id, paths: Paths.default([]) }))
    .output(GitStatusSchema),
  /** Unstage files (keeping the changes); no paths unstages everything. */
  unstage: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/unstage" })
    .input(z.object({ id: Id, paths: Paths.default([]) }))
    .output(GitStatusSchema),
  /** Throw away changes in the working folder; new (untracked) files are deleted. */
  discard: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/discard" })
    .input(z.object({ id: Id, paths: Paths.min(1) }))
    .output(GitStatusSchema),
  /** Commit what's staged. PRECONDITION_FAILED when Git doesn't know who's committing. */
  commit: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/commit" })
    .input(
      z.object({
        id: Id,
        message: z.string().trim().min(1).max(20_000),
        amend: z.boolean().default(false),
      }),
    )
    .output(z.object({ commit: GitCommitSchema, status: GitStatusSchema })),
  /** Set who commits are made as, for this repository only. */
  setIdentity: base
    .meta(write)
    .route({ method: "PUT", path: "/services/{id}/git/identity" })
    .input(
      z.object({
        id: Id,
        name: z.string().trim().min(1).max(200),
        email: z.string().trim().email().max(320),
      }),
    )
    .output(GitStatusSchema),
  /** Switch branches. `create` makes a new one from the current commit (or `from`). */
  checkout: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/checkout" })
    .input(
      z.object({
        id: Id,
        branch: BranchName,
        create: z.boolean().default(false),
        from: BranchName.optional(),
      }),
    )
    .output(GitStatusSchema),
  deleteBranch: base
    .meta(write)
    .route({ method: "DELETE", path: "/services/{id}/git/branches" })
    .input(z.object({ id: Id, branch: BranchName, force: z.boolean().default(false) }))
    .output(GitBranchesSchema),
  fetch: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/fetch" })
    .input(z.object({ id: Id }))
    .output(SyncResult),
  /** Merge the upstream branch in (fast-forward when possible). Conflicts show in status. */
  pull: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/pull" })
    .input(z.object({ id: Id }))
    .output(SyncResult),
  /** Push the current branch, setting its upstream on the first push. */
  push: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/push" })
    .input(z.object({ id: Id, remote: z.string().min(1).max(200).optional() }))
    .output(SyncResult),
  /** Stop a merge, rebase, cherry-pick or revert that stopped on conflicts. */
  abort: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/abort" })
    .input(z.object({ id: Id }))
    .output(GitStatusSchema),
  /** Put the changes away, leaving the folder clean. BAD_REQUEST when there's nothing to stash. */
  stash: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/stashes" })
    .input(
      z.object({
        id: Id,
        message: z.string().trim().max(1000).optional(),
        includeUntracked: z.boolean().default(false),
      }),
    )
    .output(GitStatusSchema),
  /**
   * Bring a stash's changes back, keeping it (`apply`) or removing it (`pop`). On conflicts,
   * `conflicted` is set, the conflicted files show in the status and the stash is kept.
   */
  stashApply: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/stashes/apply" })
    .input(z.object({ id: Id, hash: StashHash, pop: z.boolean().default(false) }))
    .output(z.object({ status: GitStatusSchema, conflicted: z.boolean() })),
  stashDrop: base
    .meta(write)
    .route({ method: "DELETE", path: "/services/{id}/git/stashes" })
    .input(z.object({ id: Id, hash: StashHash }))
    .output(z.object({ stashes: z.array(GitStashSchema) })),
  /** Tag HEAD, or `commit`. A message makes an annotated tag. */
  createTag: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/tags" })
    .input(
      z.object({
        id: Id,
        name: TagName,
        commit: z
          .string()
          .regex(/^[0-9a-f]{4,64}$/i)
          .optional(),
        message: z.string().trim().max(10_000).optional(),
      }),
    )
    .output(z.object({ tags: z.array(GitTagSchema) })),
  /** Delete a local tag (a pushed copy stays on the remote). */
  deleteTag: base
    .meta(write)
    .route({ method: "DELETE", path: "/services/{id}/git/tags" })
    .input(z.object({ id: Id, name: TagName }))
    .output(z.object({ tags: z.array(GitTagSchema) })),
  /** Push one tag, or every tag when `name` is left out. */
  pushTags: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/tags/push" })
    .input(z.object({ id: Id, name: TagName.optional(), remote: RemoteName.optional() }))
    .output(SyncResult),
  addRemote: base
    .meta(write)
    .route({ method: "POST", path: "/services/{id}/git/remotes" })
    .input(
      z.object({
        id: Id,
        name: z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9][\w.-]{0,99}$/, "Use letters, digits, dots, dashes"),
        url: z.string().trim().min(1).max(2000),
      }),
    )
    .output(GitStatusSchema),

  /**
   * Clone a repository into a new folder, to add it as an app. Only https, ssh and git URLs
   * (no local paths or helper transports).
   */
  clone: base
    .meta({ access: { kind: "permission", permissions: ["PROJECT_CREATE"], scope: "workspace" } })
    .route({ method: "POST", path: "/git/clone" })
    .input(
      z.object({
        url: z.string().trim().min(1).max(2000),
        /** Absolute folder to clone into; it must not exist yet (or be empty). */
        path: z.string().min(1).max(1000),
      }),
    )
    .output(z.object({ path: z.string() })),
};
