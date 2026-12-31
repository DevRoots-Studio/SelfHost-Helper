import type { GitStatus, Service } from "@selfhost/contracts";
import {
  ArchiveIcon,
  FolderGitIcon,
  GitBranchPlusIcon,
  HistoryIcon,
  ListTodoIcon,
  TagIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button, Empty, SegmentedControl } from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { refresh } from "../../../../lib/state/registry";
import { useBack } from "../../../../lib/device/back";
import { usePhone } from "../../../../lib/device/phone";
import { useRemote } from "../../../../lib/state/remote";
import { cn } from "../../../../lib/cn";
import { useAction } from "../../../../lib/state/use-action";
import { useMe } from "../../../workspace/use-me";
import { projectAtom } from "../../atoms";
import { ChangesPanel, type Selection } from "./changes-panel";
import { DiffView } from "./diff-view";
import { gitStatusAtom } from "./git-atoms";
import { GitToolbar } from "./git-toolbar";
import { HistoryPanel } from "./history-panel";
import { StashesPanel } from "./stashes-panel";
import { TagsPanel } from "./tags-panel";

/** Git for the app's folder (16-v0-feature-parity "Git", ADR-0042). */
export function GitTab({ connectionId, projectId }: { connectionId: string; projectId: string }) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  if (!service) return null;
  return <Git connectionId={connectionId} service={service} />;
}

function Git({ connectionId, service }: { connectionId: string; service: Service }) {
  const key = `${connectionId}:${service.id}` as const;
  const status = useRemote(gitStatusAtom(key));
  const { can } = useMe(connectionId);
  const write = can("GIT_WRITE");
  // Back from another window (an editor, a terminal): show what changed there right away.
  useEffect(() => {
    const onFocus = () => refresh(gitStatusAtom(key));
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [key]);
  const init = useAction(async () => {
    await (await daemon(connectionId)).git.init({ id: service.id });
    refresh(gitStatusAtom(key));
  });

  if (!status.available) {
    return (
      <Empty
        icon={<FolderGitIcon />}
        title="Git isn't installed on the engine's computer"
        className="pt-20"
      >
        Install Git where the engine runs (git-scm.com), then come back. Settings → Tools shows
        what's installed.
      </Empty>
    );
  }
  if (!status.repo) {
    return (
      <Empty
        icon={<GitBranchPlusIcon />}
        title="This app isn't in a Git repository"
        className="pt-20"
        action={
          write ? (
            <div className="flex flex-col items-center gap-2">
              <Button onClick={() => void init.run()} disabled={init.pending}>
                <GitBranchPlusIcon />
                Start a repository
              </Button>
              {init.error && <p className="text-sm text-destructive-foreground">{init.error}</p>}
            </div>
          ) : undefined
        }
      >
        Git keeps every version of your code, so you can see what changed, go back, and share it on
        GitHub or anywhere else.
      </Empty>
    );
  }
  return <Workspace connectionId={connectionId} service={service} status={status} write={write} />;
}

type View = "changes" | "history" | "stashes" | "tags";

function Workspace({
  connectionId,
  service,
  status,
  write,
}: {
  connectionId: string;
  service: Service;
  status: GitStatus;
  write: boolean;
}) {
  const [view, setView] = useState<View>("changes");
  const [picked, setPicked] = useState<Selection | null>(null);
  // Under 40rem of room the changes and the diff take turns (P1): this says which one shows.
  const [detail, setDetail] = useState(false);
  // Keep the selection on a file that still has changes; else the first one.
  const selection = pick(status, picked);
  useBack(usePhone() && view === "changes" && detail, () => setDetail(false));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <GitToolbar connectionId={connectionId} service={service} status={status} write={write}>
        <SegmentedControl<View>
          aria-label="Git view"
          value={view}
          onValueChange={setView}
          options={[
            { value: "changes", label: "Changes", icon: <ListTodoIcon /> },
            { value: "history", label: "History", icon: <HistoryIcon /> },
            { value: "stashes", label: "Stashes", icon: <ArchiveIcon /> },
            { value: "tags", label: "Tags", icon: <TagIcon /> },
          ]}
        />
      </GitToolbar>
      {view === "changes" ? (
        <div data-git-workspace className="@container flex min-h-0 flex-1">
          <ChangesPanel
            className={cn(detail && "@max-[40rem]:hidden")}
            connectionId={connectionId}
            service={service}
            status={status}
            write={write}
            selection={selection}
            onSelect={(next) => {
              setPicked(next);
              setDetail(true);
            }}
          />
          <div className={cn("flex min-w-0 flex-1 flex-col", !detail && "@max-[40rem]:hidden")}>
            {selection ? (
              <DiffView
                connectionId={connectionId}
                serviceId={service.id}
                selection={selection}
                onBack={(back) => {
                  setDetail(false);
                  // Back returns focus to the file it came from.
                  const workspace = back.closest("[data-git-workspace]");
                  requestAnimationFrame(() =>
                    workspace?.querySelector<HTMLElement>("[data-changes] [aria-current]")?.focus(),
                  );
                }}
              />
            ) : (
              <Empty title="Nothing changed" className="pt-24">
                {status.head
                  ? "Everything matches the last commit. Edit files in the Code tab and they show up here."
                  : "Add files to the app's folder, then commit them here."}
              </Empty>
            )}
          </div>
        </div>
      ) : view === "history" ? (
        <HistoryPanel connectionId={connectionId} serviceId={service.id} write={write} />
      ) : view === "stashes" ? (
        <StashesPanel
          connectionId={connectionId}
          serviceId={service.id}
          status={status}
          write={write}
        />
      ) : (
        <TagsPanel
          connectionId={connectionId}
          serviceId={service.id}
          status={status}
          write={write}
        />
      )}
    </div>
  );
}

function pick(status: GitStatus, picked: Selection | null): Selection | null {
  if (picked) {
    const file = status.files.find((f) => f.path === picked.path);
    if (file && (picked.staged ? file.staged : file.unstaged || file.conflicted)) return picked;
  }
  const first =
    status.files.find((f) => f.conflicted) ??
    status.files.find((f) => f.unstaged) ??
    status.files.find((f) => f.staged);
  if (!first) return null;
  return { path: first.path, staged: !first.unstaged && !first.conflicted };
}
