import type { GitDiff } from "@selfhost/contracts";
import { ChevronLeftIcon, FileDiffIcon } from "lucide-react";
import { Button, Empty } from "../../../../components/ui";
import { cn } from "../../../../lib/cn";
import { useRemote } from "../../../../lib/state/remote";
import type { Selection } from "./changes-panel";
import { gitDiffAtom } from "./git-atoms";
import { diffStats, parseDiff, type DiffRow } from "./parse-diff";

/** Rows shown at most; a bigger diff is better read in a terminal. */
const MAX_ROWS = 5000;

const ROW: Record<DiffRow["kind"], string> = {
  add: "bg-success/10 text-foreground",
  del: "bg-destructive/10 text-foreground",
  ctx: "text-foreground/85",
  hunk: "bg-info/8 text-info-foreground",
  meta: "text-muted-foreground italic",
};

/** One file's changes, line by line, with the old and new line numbers. */
export function DiffView({
  connectionId,
  serviceId,
  selection,
  onBack,
}: {
  connectionId: string;
  serviceId: string;
  selection: Selection;
  /** Shown only when the diff has the whole width to itself (under 40rem). */
  onBack(button: HTMLElement): void;
}) {
  const diff = useRemote(
    gitDiffAtom(
      `${connectionId}:${serviceId}:${selection.staged ? "staged" : "work"}:${selection.path}`,
    ),
  );
  const rows = parseDiff(diff.diff);
  const { added, removed } = diffStats(rows);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-3 touch:h-12 border-b border-border px-4 text-sm @max-[40rem]:ps-1.5">
        <Button
          variant="ghost-muted"
          size="sm"
          className="hidden shrink-0 @max-[40rem]:inline-flex"
          onClick={(e) => onBack(e.currentTarget)}
        >
          <ChevronLeftIcon />
          Back to changes
        </Button>
        <span className="truncate font-mono text-xs">{selection.path}</span>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
          {selection.staged ? "Staged" : "Not staged"}
        </span>
        <span className="ms-auto flex shrink-0 gap-2 font-mono text-xs tabular-nums">
          <span className="text-success-foreground">+{added}</span>
          <span className="text-destructive-foreground">−{removed}</span>
        </span>
      </div>
      <DiffBody diff={diff} />
    </div>
  );
}

/** A unified diff as rows: the part of the view below its header. */
export function DiffBody({ diff }: { diff: GitDiff }) {
  const rows = parseDiff(diff.diff);
  return (
    <>
      {diff.binary ? (
        <Empty icon={<FileDiffIcon />} title="A binary file" className="pt-20">
          Its contents can't be shown as text.
        </Empty>
      ) : rows.length === 0 ? (
        <Empty icon={<FileDiffIcon />} title="No differences to show" className="pt-20">
          Only the file's mode or name changed.
        </Empty>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto bg-background pb-(--safe-bottom)">
          <table className="w-full border-collapse font-mono text-xs leading-5">
            <tbody>
              {rows.slice(0, MAX_ROWS).map((row, i) => (
                <tr key={i} className={ROW[row.kind]}>
                  <td className="w-12 border-r border-border/60 px-2 text-end text-muted-foreground/70 select-none">
                    {row.old ?? ""}
                  </td>
                  <td className="w-12 border-r border-border/60 px-2 text-end text-muted-foreground/70 select-none">
                    {row.new ?? ""}
                  </td>
                  <td
                    className={cn(
                      "w-5 text-center select-none",
                      row.kind === "add" && "text-success-foreground",
                      row.kind === "del" && "text-destructive-foreground",
                    )}
                  >
                    {row.kind === "add"
                      ? "+"
                      : row.kind === "del"
                        ? "−"
                        : row.kind === "hunk"
                          ? "@@"
                          : ""}
                  </td>
                  <td className="pe-4 whitespace-pre">{row.text || " "}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(rows.length > MAX_ROWS || diff.truncated) && (
            <p className="px-4 py-3 text-xs text-muted-foreground">
              This diff is too large to show whole. Run git diff in the console to see all of it.
            </p>
          )}
        </div>
      )}
    </>
  );
}
