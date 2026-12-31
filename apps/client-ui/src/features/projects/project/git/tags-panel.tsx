import type { GitStatus, GitTag } from "@selfhost/contracts";
import { PlusIcon, TagIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button, ConfirmDialog, Dialog, Empty, Field, Input } from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { count } from "../../../../lib/count";
import { relativeTime } from "../../../../lib/relative-time";
import { useRemote } from "../../../../lib/state/remote";
import { useAction } from "../../../../lib/state/use-action";
import { refreshGit } from "./changes-panel";
import { gitTagsAtom } from "./git-atoms";

/** Tags, newest first: add one to HEAD, push them, delete local ones. */
export function TagsPanel({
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
  const { tags } = useRemote(gitTagsAtom(`${connectionId}:${serviceId}`));
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<GitTag | null>(null);
  const hasRemote = status.remotes.length > 0;

  const push = useAction(async (name?: string) => {
    await (await daemon(connectionId)).git.pushTags({ id: serviceId, name });
    toast.success(name ? `Pushed ${name}.` : "Pushed all tags.", { id: `git-tags:${serviceId}` });
  });
  const remove = useAction(async (tag: GitTag) => {
    await (await daemon(connectionId)).git.deleteTag({ id: serviceId, name: tag.name });
    refreshGit(connectionId, serviceId);
    setDeleting(null);
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-11 shrink-0 items-center gap-2 border-b border-border px-4 py-1.5">
        <span className="text-sm text-muted-foreground">
          {tags.length === 0 ? "No tags" : count(tags.length, "tag", "tags")}
        </span>
        <div className="flex-1" />
        {write && (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={push.pending || tags.length === 0 || !hasRemote}
              onClick={() => void push.run()}
            >
              <UploadIcon />
              Push all
            </Button>
            <Button size="sm" disabled={!status.head} onClick={() => setCreating(true)}>
              <PlusIcon />
              New tag
            </Button>
          </>
        )}
      </div>
      {push.error && (
        <p className="border-b border-border px-4 py-2 text-sm whitespace-pre-wrap text-destructive-foreground">
          {push.error}
        </p>
      )}
      {tags.length === 0 ? (
        <Empty icon={<TagIcon />} title="No tags yet" className="pt-24">
          A tag names a commit, like v1.0, so you can find it again. Tag the latest commit here, or
          any commit from History.
        </Empty>
      ) : (
        <ul className="min-h-0 flex-1 divide-y divide-border/60 overflow-y-auto pb-(--safe-bottom)">
          {tags.map((t) => (
            <li key={t.name} className="flex items-start gap-3 px-4 py-3 phone:flex-wrap">
              <TagIcon className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 phone:basis-3/5">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-mono text-sm font-medium">{t.name}</span>
                  <span className="rounded-full border border-border bg-muted px-1.5 text-xs leading-4 text-muted-foreground">
                    {t.annotated ? "Annotated" : "Lightweight"}
                  </span>
                </span>
                {t.message && (
                  <span className="text-sm whitespace-pre-wrap text-foreground/85">
                    {t.message}
                  </span>
                )}
                <span className="text-xs text-muted-foreground">
                  <span className="font-mono">{t.short}</span> {t.subject}
                  {" · "}
                  {t.tagger ? `${t.tagger}, ` : ""}
                  {relativeTime(t.at)}
                </span>
              </div>
              {write && (
                <div className="flex shrink-0 items-center gap-1 phone:ms-auto">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={push.pending || !hasRemote}
                    onClick={() => void push.run(t.name)}
                  >
                    <UploadIcon />
                    Push
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={`Delete tag ${t.name}`}
                    onClick={() => setDeleting(t)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <TagDialog
        open={creating}
        onOpenChange={setCreating}
        connectionId={connectionId}
        serviceId={serviceId}
        target={null}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete the tag ${deleting?.name ?? ""}?`}
        description="Only this copy is removed. A tag that was already pushed stays on the remote."
        confirmLabel="Delete tag"
        pending={remove.pending}
        error={remove.error}
        onConfirm={() => deleting && void remove.run(deleting)}
      />
    </div>
  );
}

/** Name a tag on HEAD (`target` null) or on a commit from History. */
export function TagDialog({
  open,
  onOpenChange,
  connectionId,
  serviceId,
  target,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  connectionId: string;
  serviceId: string;
  target: { hash: string; short: string } | null;
}) {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const create = useAction(async () => {
    await (
      await daemon(connectionId)
    ).git.createTag({
      id: serviceId,
      name: name.trim(),
      commit: target?.hash,
      message: message.trim() || undefined,
    });
    refreshGit(connectionId, serviceId);
    setName("");
    setMessage("");
    onOpenChange(false);
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New tag"
      description={target ? `On commit ${target.short}.` : "On the latest commit."}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="new-tag" disabled={!name.trim() || create.pending}>
            Create tag
          </Button>
        </>
      }
    >
      <form
        id="new-tag"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void create.run();
        }}
      >
        <Field label="Name" error={create.error}>
          <Input
            autoFocus
            value={name}
            placeholder="v1.0.0"
            onChange={(e) => setName(e.target.value.replace(/\s+/g, "-"))}
          />
        </Field>
        <Field
          label="Message (optional)"
          description="With a message the tag is annotated: it keeps who made it, and when."
        >
          <Input value={message} onChange={(e) => setMessage(e.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}
