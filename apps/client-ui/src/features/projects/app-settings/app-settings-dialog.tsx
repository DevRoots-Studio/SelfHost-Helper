import { useAtomValue } from "@effect/atom-react";
import type { Project } from "@selfhost/contracts";
import {
  KeyRoundIcon,
  PlayCircleIcon,
  SearchIcon,
  SlidersHorizontalIcon,
  TerminalSquareIcon,
  TriangleAlertIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { Suspense, useState } from "react";
import {
  Modal,
  ModalClose,
  ModalTitle,
  Skeleton,
  SkeletonText,
  UnsavedDialog,
} from "../../../components/ui";
import { cn } from "../../../lib/cn";
import { useRemote } from "../../../lib/state/remote";
import { useMe } from "../../workspace/use-me";
import { AppIcon } from "../app-icon";
import { projectAtom } from "../atoms";
import {
  appSettingsAtom,
  closeAppSettings,
  holdUnsaved,
  openAppSettings,
  unsavedWork,
  type AppSettingsSection,
  type UnsavedWork,
} from "./app-settings-state";
import { CommandsSection } from "./commands-section";
import { EnvSection, GeneralSection, RemoveSection, RunningSection } from "./sections";

const SECTIONS: readonly {
  id: AppSettingsSection;
  label: string;
  description: string;
  icon: LucideIcon;
  terms: string;
}[] = [
  {
    id: "general",
    label: "General",
    description: "Name, color and icon.",
    icon: SlidersHorizontalIcon,
    terms: "name rename color colour icon look",
  },
  {
    id: "running",
    label: "Running",
    description: "Restarts, starting with the computer, folder and port.",
    icon: PlayCircleIcon,
    terms: "restart crash autostart start with computer boot folder path port",
  },
  {
    id: "commands",
    label: "Commands",
    description:
      "What installs, builds and starts your app. Changes apply the next time it starts.",
    icon: TerminalSquareIcon,
    terms:
      "commands install build start run script npm working folder workdir static files output steps",
  },
  {
    id: "environment",
    label: "Environment",
    description:
      "Values your app reads from its environment. Changes apply the next time it starts. PORT is set for you.",
    icon: KeyRoundIcon,
    terms: "environment variables env secrets keys api token config",
  },
  {
    id: "danger",
    label: "Danger zone",
    description: "Remove this app from SelfHost Helper.",
    icon: TriangleAlertIcon,
    terms: "remove delete uninstall forget",
  },
];

/** One app's settings as a pop-up (opened from the sidebar menu or the app page). */
export function AppSettingsDialog({ connectionId }: { connectionId: string }) {
  const { projectId } = useAtomValue(appSettingsAtom);
  // W1: leaving with unsaved variables asks first; `leaving` is where to go after.
  const [leaving, setLeaving] = useState<{ go(): void; work: UnsavedWork } | null>(null);
  const [saving, setSaving] = useState(false);
  const guard = (go: () => void) => {
    const work = unsavedWork();
    if (work) setLeaving({ go, work });
    else go();
  };
  const leave = (go: () => void) => {
    holdUnsaved(null);
    setLeaving(null);
    go();
  };
  return (
    <>
      <UnsavedDialog
        open={leaving !== null}
        name={leaving?.work.name ?? null}
        pending={saving}
        onCancel={() => setLeaving(null)}
        onDiscard={() => leaving && leave(leaving.go)}
        onSave={() => {
          if (!leaving) return;
          setSaving(true);
          void leaving.work.save().then((ok) => {
            setSaving(false);
            if (ok) leave(leaving.go);
            else setLeaving(null);
          });
        }}
      />
      <Modal
        open={projectId !== null}
        onOpenChange={(open) => !open && guard(closeAppSettings)}
        label="App settings"
        className="h-[min(40rem,calc(100vh-5rem))] max-w-4xl"
      >
        {projectId !== null && (
          <Suspense fallback={<BodySkeleton />}>
            <Body connectionId={connectionId} projectId={projectId} guard={guard} />
          </Suspense>
        )}
      </Modal>
    </>
  );
}

function Body({
  connectionId,
  projectId,
  guard,
}: {
  connectionId: string;
  projectId: string;
  guard(go: () => void): void;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const { section } = useAtomValue(appSettingsAtom);
  const { can } = useMe(connectionId);
  const [query, setQuery] = useState("");
  if (!project) return null;

  const allowed = SECTIONS.filter(
    (s) =>
      (s.id !== "environment" || can("ENV_VIEW")) && (s.id !== "danger" || can("PROJECT_DELETE")),
  );
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = words.length
    ? allowed.filter((s) => {
        const hay = `${s.label} ${s.description} ${s.terms}`.toLowerCase();
        return words.every((w) => hay.includes(w));
      })
    : allowed;
  const current = allowed.find((s) => s.id === section) ?? allowed[0]!;

  return (
    <div className="flex min-h-0 flex-1">
      <nav
        aria-label="App settings sections"
        className="flex w-56 shrink-0 flex-col gap-3 border-r border-border bg-sidebar px-3 pt-5 pb-3"
      >
        <div className="flex min-w-0 items-center gap-2 px-2">
          <AppIcon project={project} className="size-4" />
          <span className="truncate text-sm font-semibold">{project.name}</span>
        </div>
        <label className="flex h-8 items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-sm focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/24">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown[0]) {
                const id = shown[0].id;
                guard(() => openAppSettings(projectId, id));
                setQuery("");
              }
              if (e.key === "Escape" && query) {
                e.stopPropagation();
                setQuery("");
              }
            }}
            placeholder="Search"
            aria-label="Search app settings"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          )}
        </label>
        <div className="flex flex-col gap-0.5">
          {shown.length === 0 && (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">Nothing matches.</p>
          )}
          {shown.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={id === current.id ? "page" : undefined}
              onClick={() => {
                if (id !== current.id) guard(() => openAppSettings(projectId, id));
                setQuery("");
              }}
              className={cn(
                "flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-sidebar-foreground outline-none transition-colors hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:text-muted-foreground",
                id === current.id &&
                  "bg-sidebar-row-active font-medium shadow-xs/5 hover:bg-sidebar-row-active [&_svg]:text-foreground",
                id === "danger" && "[&_svg]:text-destructive-foreground/80",
              )}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex shrink-0 items-start justify-between gap-4 px-8 pt-6 pb-4">
          <div className="flex flex-col gap-1">
            <ModalTitle className="font-heading text-2xl leading-tight">{current.label}</ModalTitle>
            <p className="text-sm text-muted-foreground">{current.description}</p>
          </div>
          <ModalClose className="-mt-1 -mr-3" />
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-10">
          <Suspense fallback={<SectionSkeleton />}>
            <SectionBody connectionId={connectionId} project={project} section={current.id} />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

function SectionBody({
  connectionId,
  project,
  section,
}: {
  connectionId: string;
  project: Project;
  section: AppSettingsSection;
}) {
  const service = project.services[0];
  switch (section) {
    case "general":
      return <GeneralSection key={project.id} connectionId={connectionId} project={project} />;
    case "running":
      return service ? <RunningSection connectionId={connectionId} service={service} /> : null;
    case "commands":
      return service ? <CommandsSection connectionId={connectionId} service={service} /> : null;
    case "environment":
      return service ? <EnvSection connectionId={connectionId} service={service} /> : null;
    case "danger":
      return (
        <RemoveSection connectionId={connectionId} projectId={project.id} name={project.name} />
      );
  }
}

/** The dialog's body before the app loads: a nav column beside a section. */
function BodySkeleton() {
  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-52 shrink-0 flex-col gap-1 p-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-7" />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-6 px-8 pt-6">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-3.5 w-72 max-w-full" />
        </div>
        <SectionSkeleton />
      </div>
    </div>
  );
}

/** A section's first fields: label above a control. */
function SectionSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-9" />
        </div>
      ))}
      <SkeletonText lines={2} />
    </div>
  );
}
