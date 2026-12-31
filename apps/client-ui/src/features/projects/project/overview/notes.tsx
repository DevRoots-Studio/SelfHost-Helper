import type { Project } from "@selfhost/contracts";
import { PencilIcon, PlusIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, Panel, SwapLabel } from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { errorMessage } from "../../../../lib/errors";
import { isMac } from "../../../../lib/platform";
import { refresh } from "../../../../lib/state/registry";
import { projectAtom, projectsAtom } from "../../atoms";
import { PANEL } from "./layout";

/** Notes people keep about the app: what it's for, how to log in, what to watch out for. */
export function Notes({
  connectionId,
  project,
  canEdit,
}: {
  connectionId: string;
  project: Project;
  canEdit: boolean;
}) {
  const saved = project.description ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const editing = draft !== null;
  useEffect(() => {
    if (editing) box.current?.focus();
  }, [editing]);

  const save = async () => {
    if (draft === null) return;
    if (draft.trim() === saved.trim()) return setDraft(null);
    setPending(true);
    setError(null);
    try {
      await (await daemon(connectionId)).projects.update({ id: project.id, description: draft });
      refresh(projectsAtom(connectionId), projectAtom(`${connectionId}:${project.id}`));
      setDraft(null);
    } catch (e) {
      setError(`Couldn't save the notes. ${errorMessage(e)}`);
    } finally {
      setPending(false);
    }
  };

  return (
    <Panel
      title="Notes"
      className={PANEL}
      actions={
        canEdit &&
        !editing &&
        saved && (
          <Button variant="ghost" size="sm" onClick={() => setDraft(saved)}>
            <PencilIcon />
            Edit
          </Button>
        )
      }
      bodyClassName="pt-3"
    >
      {editing ? (
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <textarea
            ref={box}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void save();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setDraft(null);
                setError(null);
              }
            }}
            aria-label="Notes"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "notes-error" : undefined}
            maxLength={10_000}
            rows={6}
            placeholder="e.g. Admin login is in the team vault. Restart after changing .env."
            className="min-h-28 w-full resize-y phone:field-sizing-content phone:max-h-[40dvh] phone:min-h-20 phone:resize-none rounded-lg border border-input bg-background px-3 py-2 text-sm leading-relaxed shadow-xs/5 outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/24"
          />
          {error && (
            <p id="notes-error" className="text-xs text-destructive-foreground">
              {error}
            </p>
          )}
          <div className="flex items-center justify-end gap-2">
            <span className="me-auto text-xs text-muted-foreground touch:invisible">
              {isMac() ? "⌘" : "Ctrl+"}Enter to save
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={pending}>
              <SwapLabel
                show={pending ? "Saving…" : "Save notes"}
                all={["Save notes", "Saving…"]}
              />
            </Button>
          </div>
        </form>
      ) : saved ? (
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{saved}</p>
      ) : (
        <div className="flex flex-col items-start gap-2.5">
          <p className="text-sm text-muted-foreground">
            {canEdit
              ? "Keep what's worth remembering here: what it's for, how to log in, what to watch out for."
              : "No notes about this app yet."}
          </p>
          {canEdit && (
            <Button variant="outline" size="sm" onClick={() => setDraft("")}>
              <PlusIcon />
              Add notes
            </Button>
          )}
        </div>
      )}
    </Panel>
  );
}
