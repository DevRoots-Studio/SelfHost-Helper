import type { GitStash, GitStatus } from "@selfhost/contracts";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronLeftIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  Button,
  ConfirmDialog,
  Dialog,
  Empty,
  Field,
  Input,
  Switch,
} from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { cn } from "../../../../lib/cn";
import { count } from "../../../../lib/count";
import { useBack } from "../../../../lib/device/back";
import { usePhone } from "../../../../lib/device/phone";
import { relativeTime } from "../../../../lib/relative-time";
import { useRemote } from "../../../../lib/state/remote";
import { useAction } from "../../../../lib/state/use-action";
import { refreshGit } from "./changes-panel";
import { DiffBody } from "./diff-view";
import { gitStashDiffAtom, gitStashesAtom } from "./git-atoms";

/** Saved stashes: put changes away, bring them back, and read what a stash holds. */
export function StashesPanel({
  connectionId,
  serviceId,
  status,
  write,
}: {
  connectionId: string;
  serviceId: string;
  status: GitStatus;
  write: boolean;
}) {
  const { stashes } = useRemote(gitStashesAtom(`${connectionId}:${serviceId}`));
  const [picked, setPicked] = useState<string | null>(null);
  // Under 40rem the list and the stash take turns, as changes and their diff do.
  const [detail, setDetail] = useState(false);
  useBack(usePhone() && detail && stashes.length > 0, () => setDetail(false));
  const [creating, setCreating] = useState(false);
  const [dropping, setDropping] = useState<GitStash | null>(null);
  const selected = stashes.find((s) => s.hash === picked) ?? stashes[0];

  const restore = useAction(async (stash: GitStash, pop: boolean) => {
    const git = (await daemon(connectionId)).git;
    try {
      const { status: after, conflicted } = await git.stashApply({
        id: serviceId,
        hash: stash.hash,
        pop,
      });
      const files = after.files.filter((f) => f.conflicted).length;
      if (conflicted) {
        // Conflicted files list in the Changes tab, like those of a merge. Git keeps the stash.
        toast.warning(
          `${count(files, "file has", "files have")} conflicts. Fix ${files === 1 ? "it" : "them"} in the Code tab, then stage. The stash was kept.`,
          { id: `git-stash:${serviceId}` },
        );
      } else {
        toast.success(pop ? "Restored and removed the stash." : "Applied the stash.", {
          id: `git-stash:${serviceId}`,
        });
        if (pop) setDetail(false);
      }
    } finally {
      refreshGit(connectionId, serviceId);
    }
  });
  const drop = useAction(async (stash: GitStash) => {
    await (await daemon(connectionId)).git.stashDrop({ id: serviceId, hash: stash.hash });
    refreshGit(connectionId, serviceId);
    setDropping(null);
    setDetail(false);
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-11 shrink-0 items-center gap-3 border-b border-border px-4 py-1.5">
        <span className="text-sm text-muted-foreground">
          {stashes.length === 0 ? "Nothing stashed" : count(stashes.length, "stash", "stashes")}
        </span>
        <div className="flex-1" />
        {write && (
          <Button
            size="sm"
            variant="outline"
            disabled={!status.head || status.files.length === 0}
            onClick={() => setCreating(true)}
          >
            <PlusIcon />
            Stash changes
          </Button>
        )}
      </div>
      {restore.error && (
        <p className="border-b border-border px-4 py-2 text-sm whitespace-pre-wrap text-destructive-foreground">
          {restore.error}
        </p>
      )}
      {stashes.length === 0 || !selected ? (
        <Empty icon={<ArchiveIcon />} title="No stashes" className="pt-24">
          Stash puts your changes away so the folder is clean, for switching branches or pulling.
          Bring them back from here.
        </Empty>
      ) : (
        <div className="@container flex min-h-0 flex-1">
          <ul
            className={cn(
              "w-full max-w-sm shrink-0 overflow-y-auto border-r border-border @max-[40rem]:max-w-none",
              detail && "@max-[40rem]:hidden",
            )}
          >
            {stashes.map((s) => (
              <li key={s.hash} className="border-b border-border/60">
                <button
                  type="button"
                  aria-current={s.hash === selected.hash ? "true" : undefined}
                  onClick={() => {
                    setPicked(s.hash);
                    setDetail(true);
                  }}
                  className={cn(
                    "flex w-full cursor-pointer flex-col gap-0.5 px-4 py-2.5 text-start hover:bg-accent/50",
                    s.hash === selected.hash && "bg-accent",
                  )}
                >
                  <span className="truncate text-sm font-medium">{s.message}</span>
                  <span className="text-xs text-muted-foreground">
                    {s.branch ? `on ${s.branch} · ` : ""}
                    {relativeTime(s.at)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <div className={cn("flex min-w-0 flex-1 flex-col", !detail && "@max-[40rem]:hidden")}>
            <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-1">
              <Button
                variant="ghost-muted"
                size="xs"
                className="hidden @max-[40rem]:inline-flex"
                onClick={() => setDetail(false)}
              >
                <ChevronLeftIcon />
                <span className="phone:sr-only">Stashes</span>
              </Button>
              <span className="min-w-0 flex-1 truncate font-mono text-xs">
                stash@{"{"}
                {selected.index}
                {"}"}
              </span>
              {write && (
                <>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={restore.pending}
                    onClick={() => void restore.run(selected, false)}
                  >
                    Apply
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={restore.pending}
                    onClick={() => void restore.run(selected, true)}
                  >
                    <ArchiveRestoreIcon />
                    Pop
                  </Button>
                  <Button size="xs" variant="outline" onClick={() => setDropping(selected)}>
                    <Trash2Icon />
                    Drop
                  </Button>
                </>
              )}
            </div>
            <StashDiff connectionId={connectionId} serviceId={serviceId} hash={selected.hash} />
          </div>
        </div>
      )}
      <StashDialog
        open={creating}
        onOpenChange={setCreating}
        connectionId={connectionId}
        serviceId={serviceId}
        hasUntracked={status.files.some((f) => f.unstaged === "untracked")}
      />
      <ConfirmDialog
        open={dropping !== null}
        onOpenChange={(open) => !open && setDropping(null)}
        title="Drop this stash?"
        description={`"${dropping?.message ?? ""}" is deleted along with the changes in it. This can't be undone.`}
        confirmLabel="Drop stash"
        pending={drop.pending}
        error={drop.error}
        onConfirm={() => dropping && void drop.run(dropping)}
      />
    </div>
  );
}

function StashDiff({
  connectionId,
  serviceId,
  hash,
}: {
  connectionId: string;
  serviceId: string;
  hash: string;
}) {
  const diff = useRemote(gitStashDiffAtom(`${connectionId}:${serviceId}:${hash}`));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DiffBody diff={diff} />
    </div>
  );
}

function StashDialog({
  open,
  onOpenChange,
  connectionId,
  serviceId,
  hasUntracked,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  connectionId: string;
  serviceId: string;
  hasUntracked: boolean;
}) {
  const [message, setMessage] = useState("");
  const [untracked, setUntracked] = useState(false);
  const stash = useAction(async () => {
    await (
      await daemon(connectionId)
    ).git.stash({
      id: serviceId,
      message: message.trim() || undefined,
      includeUntracked: untracked,
    });
    refreshGit(connectionId, serviceId);
    setMessage("");
    onOpenChange(false);
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Stash changes"
      description="Puts your changes away and leaves the folder as it was at the last commit."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="stash-changes" disabled={stash.pending}>
            Stash
          </Button>
        </>
      }
    >
      <form
        id="stash-changes"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void stash.run();
        }}
      >
        <Field label="Message (optional)" error={stash.error}>
          <Input
            autoFocus
            value={message}
            placeholder="Half-done login form"
            onChange={(e) => setMessage(e.target.value)}
          />
        </Field>
        <label className="flex items-center justify-between gap-4 text-sm">
          <span className="flex flex-col">
            Include new files
            <span className="text-xs text-muted-foreground">
              {hasUntracked
                ? "Files Git doesn't track yet go away too."
                : "There are no new files right now."}
            </span>
          </span>
          <Switch checked={untracked} onCheckedChange={setUntracked} />
        </label>
      </form>
    </Dialog>
  );
}
