import { useAtomValue } from "@effect/atom-react";
import type { Project } from "@selfhost/contracts";
import { Suspense, useMemo, useRef, useState } from "react";
import {
  SettingsSearchInput,
  SettingsSearchResults,
  useSettingFlash,
} from "../../../components/settings-search";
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
import { appSettingsIndex, searchAppSettings } from "./app-settings-search";
import { APP_SECTION_BY_ID, APP_SETTINGS_SECTIONS } from "./app-settings-sections";
import { CommandsSection } from "./commands-section";
import { ConnectDatabase } from "./connect-database";
import { AutomationSection } from "./automation-section";
import { EnvSection, GeneralSection, RemoveSection, RunningSection } from "./sections";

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
  const state = useAtomValue(appSettingsAtom);
  const { section, target } = state;
  const { can } = useMe(connectionId);
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useSettingFlash(box, target, state);
  const service = project?.services[0];
  const canViewEnv = can("ENV_VIEW");
  const canRemove = can("PROJECT_DELETE");
  const index = useMemo(
    () =>
      appSettingsIndex({
        hasService: !!service,
        hasPort: !!service && service.port !== null,
        docker: service?.driver === "docker",
        plan: service?.plan ? (service.plan.start ? "start" : "static") : "none",
        canViewEnv,
        canRemove,
        canEditEnv: can("ENV_EDIT"),
        canViewExposure: can("EXPOSURE_VIEW"),
        database: service?.kind === "database",
      }),
    [service, canViewEnv, canRemove, can],
  );
  if (!project) return null;

  const allowed = APP_SETTINGS_SECTIONS.filter(
    (s) => (s.id !== "environment" || canViewEnv) && (s.id !== "danger" || canRemove),
  );
  const searching = query.trim() !== "";
  const results = searchAppSettings(index, query);
  const current = allowed.find((s) => s.id === section) ?? allowed[0]!;
  const jump = (to: AppSettingsSection, setting: string | null = null) => {
    if (to !== current.id) guard(() => openAppSettings(projectId, to, setting));
    else openAppSettings(projectId, to, setting);
    setQuery("");
  };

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
        <SettingsSearchInput
          query={query}
          onQueryChange={setQuery}
          onSubmit={() => results[0] && jump(results[0].section, results[0].id)}
          placeholder="Search settings"
          label="Search app settings"
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {searching ? (
            <SettingsSearchResults
              query={query}
              results={results}
              sections={APP_SECTION_BY_ID}
              onPick={(item) => jump(item.section, item.id)}
              onClear={() => setQuery("")}
            />
          ) : (
            <div className="flex flex-col gap-0.5">
              {allowed.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-current={id === current.id ? "page" : undefined}
                  onClick={() => jump(id)}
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
          )}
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
        <div ref={box} className="min-h-0 flex-1 overflow-y-auto px-8 pb-10">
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
      return service ? (
        <RunningSection
          connectionId={connectionId}
          projectId={project.id}
          projectSlug={project.slug || project.name}
          service={service}
        />
      ) : null;
    case "commands":
      return service ? <CommandsSection connectionId={connectionId} service={service} /> : null;
    case "automation":
      return service ? <AutomationSection connectionId={connectionId} service={service} /> : null;
    case "environment":
      return service ? (
        <>
          <EnvSection connectionId={connectionId} service={service} />
          {service.kind !== "database" && (
            <ConnectDatabase connectionId={connectionId} service={service} />
          )}
        </>
      ) : null;
    case "danger":
      return (
        <RemoveSection
          connectionId={connectionId}
          projectId={project.id}
          name={project.name}
          database={service?.kind === "database"}
        />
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
