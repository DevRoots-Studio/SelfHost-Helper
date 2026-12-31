import type { GitCommit } from "@selfhost/contracts";
import { GitCommitHorizontalIcon, TagIcon } from "lucide-react";
import { useState } from "react";
import { Button, Empty, Tooltip } from "../../../../components/ui";
import { cn } from "../../../../lib/cn";
import { relativeTime } from "../../../../lib/relative-time";
import { useRemote } from "../../../../lib/state/remote";
import { gitLogAtom } from "./git-atoms";
import { TagDialog } from "./tags-panel";

const PAGE = 50;

/** Commits on the current branch, newest first. */
export function HistoryPanel({
  connectionId,
  serviceId,
  write,
}: {
  connectionId: string;
  serviceId: string;
  write: boolean;
}) {
  const [limit, setLimit] = useState(PAGE);
  const [tagging, setTagging] = useState<GitCommit | null>(null);
  const log = useRemote(gitLogAtom(`${connectionId}:${serviceId}:${limit}`));

  if (log.commits.length === 0) {
    return (
      <Empty icon={<GitCommitHorizontalIcon />} title="No commits yet" className="pt-24">
        Commit your changes and they start the history here.
      </Empty>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-(--safe-bottom)">
      <ol className="mx-auto flex max-w-4xl flex-col px-6 py-4 phone:px-4">
        {log.commits.map((c, i) => (
          <li key={c.hash} className="relative flex gap-4 ps-1">
            <div className="flex w-3 shrink-0 flex-col items-center pt-4">
              <span
                className={cn(
                  "size-2.5 rounded-full border-2",
                  i === 0
                    ? "border-primary bg-primary/20"
                    : "border-muted-foreground/50 bg-background",
                )}
              />
              {i < log.commits.length - 1 && <span className="w-px flex-1 bg-border" />}
            </div>
            <div className="flex min-w-0 flex-1 items-start gap-3 border-b border-border/60 py-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-medium phone:whitespace-normal phone:wrap-anywhere">
                    {c.subject}
                  </span>
                  {c.refs.map((ref) => (
                    <span
                      key={ref}
                      className={cn(
                        "rounded-full border px-1.5 text-xs leading-4 font-medium",
                        ref.startsWith("HEAD")
                          ? "border-primary/30 bg-primary/10 text-primary"
                          : ref.startsWith("tag:")
                            ? "border-warning/30 bg-warning/10 text-warning-foreground"
                            : "border-border bg-muted text-muted-foreground",
                      )}
                    >
                      {ref.startsWith("tag:") && <TagIcon className="me-0.5 inline size-2.5" />}
                      {ref.replace(/^HEAD -> /, "").replace(/^tag: /, "")}
                    </span>
                  ))}
                </span>
                <span className="text-xs text-muted-foreground">
                  {c.author} · {relativeTime(c.at)}
                  <span className="hidden phone:inline"> · </span>
                  <button
                    type="button"
                    aria-label={`Copy the hash of ${c.short}`}
                    onClick={() => void navigator.clipboard?.writeText(c.hash)}
                    className="hidden cursor-pointer py-2 font-mono phone:inline"
                  >
                    {c.short}
                  </button>
                </span>
              </div>
              {write && (
                <Tooltip content="Tag this commit">
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label={`Tag commit ${c.short}`}
                    onClick={() => setTagging(c)}
                  >
                    <TagIcon />
                  </Button>
                </Tooltip>
              )}
              <Tooltip content={c.hash}>
                <button
                  type="button"
                  onClick={() => void navigator.clipboard?.writeText(c.hash)}
                  className="shrink-0 cursor-pointer rounded px-1.5 py-0.5 touch:h-9 touch:px-2 phone:hidden font-mono text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {c.short}
                </button>
              </Tooltip>
            </div>
          </li>
        ))}
      </ol>
      {log.more && limit < 200 && (
        <div className="flex justify-center pb-8">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setLimit((l) => Math.min(l + PAGE, 200))}
          >
            Show older commits
          </Button>
        </div>
      )}
      <TagDialog
        open={tagging !== null}
        onOpenChange={(open) => !open && setTagging(null)}
        connectionId={connectionId}
        serviceId={serviceId}
        target={tagging}
      />
    </div>
  );
}
