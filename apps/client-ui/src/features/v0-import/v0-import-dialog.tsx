import { Checkbox } from "@base-ui/react/checkbox";
import { useAtomValue } from "@effect/atom-react";
import type { V0App, V0Data } from "@selfhost/client-sdk";
import { Atom } from "effect/reactivity";
import {
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleMinusIcon,
  Loader2Icon,
} from "lucide-react";
import { useState } from "react";
import { Alert, Button, Dialog, Switch, SwapLabel } from "../../components/ui";
import { connectBroker, insideClient } from "../../lib/broker/connect";
import { daemon, useConnection } from "../../lib/broker/atoms";
import { appRegistry, refresh } from "../../lib/state/registry";
import { remote, useRemote } from "../../lib/state/remote";
import { useAction } from "../../lib/state/use-action";
import { onboardingAtom } from "../onboarding/first-run-guide";
import { projectsAtom } from "../projects/atoms";
import { categoriesAtom } from "../shell/sidebar-state";
import { useMe } from "../workspace/use-me";
import { importV0Apps, type ImportApi, type ImportOutcome } from "./import-v0";

/** What SelfHost Helper v0 left on this computer (ADR-0017); "none" outside the desktop app. */
export const v0DataAtom = remote(
  async (): Promise<V0Data> =>
    insideClient() ? (await connectBroker()).v0.read() : { state: "none" },
  { label: "v0-data" },
).pipe(Atom.keepAlive);

/** Opened from Settings even after the offer was dismissed. */
export const v0ImportOpenAtom = Atom.make(false).pipe(Atom.keepAlive, Atom.withLabel("v0-import"));
export const openV0Import = () => appRegistry.set(v0ImportOpenAtom, true);

/** v0 apps not yet brought into this workspace. */
export function pendingApps(data: V0Data, connectionId: string): V0App[] {
  if (data.state !== "found") return [];
  return data.apps.filter((a) => a.imported?.connectionId !== connectionId);
}

/**
 * Whether the import is offered in this workspace right now: the engine on this computer, someone
 * who can add apps, and v0 apps not brought over or dismissed. While it is, the first-run guide
 * waits (people coming from v0 already have apps).
 */
export function useV0Offer(connectionId: string): boolean {
  const data = useRemote(v0DataAtom);
  const local = useConnection(connectionId)?.kind === "local";
  const { can } = useMe(connectionId);
  const open = useAtomValue(v0ImportOpenAtom);
  if (!local || !can("PROJECT_CREATE") || data.state !== "found") return false;
  return open || (!data.dismissed && pendingApps(data, connectionId).length > 0);
}

function importApi(connectionId: string): ImportApi {
  const call = async () => daemon(connectionId);
  return {
    listProjects: async () => (await call()).projects.list(),
    listCategories: async () => (await call()).categories.list(),
    createCategory: async (name) => (await call()).categories.create({ name, color: null }),
    detect: async (path) => (await call()).projects.detect({ path }),
    createProject: async (input) => (await call()).projects.create(input),
    updateProject: async (input) => (await call()).projects.update(input),
    setAutoStart: async (id, autoStart) => (await call()).services.update({ id, autoStart }),
    startQuickTunnel: async (id, autoStart) =>
      (await call()).tunnels.start({ id, kind: "quick", autoStart }),
    startNamedTunnel: async (uuid, serviceId) =>
      (await connectBroker()).v0.startTunnel({ uuid, connectionId, serviceId }),
    recordApp: async (uuid, projectId) =>
      (await connectBroker()).v0.recordApp({ uuid, connectionId, projectId }),
    recordGroup: async (id, categoryId) =>
      (await connectBroker()).v0.recordGroup({ id, connectionId, categoryId }),
  };
}

export function V0ImportDialog({ connectionId }: { connectionId: string }) {
  const offered = useV0Offer(connectionId);
  const data = useRemote(v0DataAtom);
  if (!offered || data.state !== "found") return null;
  return <Body connectionId={connectionId} data={data} />;
}

function Body({
  connectionId,
  data,
}: {
  connectionId: string;
  data: Extract<V0Data, { state: "found" }>;
}) {
  const pending = pendingApps(data, connectionId);
  const [selected, setSelected] = useState(() => new Set(pending.map((a) => a.uuid)));
  const [startApps, setStartApps] = useState(true);
  const [outcomes, setOutcomes] = useState<ImportOutcome[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);

  const close = () => {
    appRegistry.set(v0ImportOpenAtom, false);
    refresh(v0DataAtom);
  };
  const dismiss = useAction(async () => {
    if (!data.dismissed) await (await connectBroker()).v0.dismiss();
    close();
  });
  const run = useAction(async () => {
    const apps = data.apps.filter((a) => selected.has(a.uuid));
    setOutcomes([]);
    setCurrent(apps[0]?.uuid ?? null);
    const done = await importV0Apps({
      apps,
      groups: data.groups.map((g) => ({
        id: g.id,
        name: g.name,
        categoryId: g.imported?.connectionId === connectionId ? g.imported.categoryId : null,
      })),
      connectionId,
      api: importApi(connectionId),
      startApps,
      onProgress: (outcome) => {
        setOutcomes((list) => [...(list ?? []), outcome]);
        const next = apps[apps.findIndex((a) => a.uuid === outcome.uuid) + 1];
        setCurrent(next?.uuid ?? null);
      },
    });
    refresh(projectsAtom(connectionId), categoriesAtom(connectionId));
    // They have their apps: the first-run guide's example isn't needed.
    if (done.some((o) => o.status === "imported")) {
      await (await daemon(connectionId)).onboarding.complete();
      refresh(onboardingAtom(connectionId));
    }
  });

  const importing = outcomes !== null;
  const finished = importing && current === null && !run.pending;
  const count = selected.size;
  const footer = finished ? (
    <Button onClick={close}>Done</Button>
  ) : (
    <>
      <Button
        variant="outline"
        disabled={run.pending || dismiss.pending}
        onClick={() => void dismiss.run()}
      >
        Not now
      </Button>
      <Button disabled={count === 0 || run.pending} onClick={() => void run.run()}>
        <SwapLabel
          show={run.pending ? "Importing…" : count === 1 ? "Import 1 app" : `Import ${count} apps`}
          all={["Importing…", `Import ${count} apps`, "Import 1 app"]}
        />
      </Button>
    </>
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !run.pending && close()}
      title="Bring over your apps from v0"
      description={
        <>
          SelfHost Helper v0 had {data.apps.length === 1 ? "1 app" : `${data.apps.length} apps`} on
          this computer. They’re added here with their settings, groups and start commands. v0’s
          files aren’t changed, and a copy of them is kept.
        </>
      }
      footer={footer}
      className="max-w-xl"
    >
      <div className="flex flex-col gap-4 px-5">
        <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto" aria-label="v0 apps">
          {data.apps.map((app) => {
            const outcome = outcomes?.find((o) => o.uuid === app.uuid);
            const already = app.imported?.connectionId === connectionId;
            return (
              <li key={app.uuid} className="flex items-start gap-3 rounded-lg px-2 py-1.5">
                {importing ? (
                  <Status
                    outcome={outcome}
                    active={current === app.uuid}
                    picked={selected.has(app.uuid)}
                  />
                ) : (
                  <Checkbox.Root
                    aria-label={`Import ${app.name}`}
                    checked={selected.has(app.uuid)}
                    onCheckedChange={(on) => {
                      const next = new Set(selected);
                      if (on) next.add(app.uuid);
                      else next.delete(app.uuid);
                      setSelected(next);
                    }}
                    className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-input bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring data-checked:border-primary data-checked:bg-primary"
                  >
                    <Checkbox.Indicator className="text-primary-foreground">
                      <CheckIcon className="size-3" />
                    </Checkbox.Indicator>
                  </Checkbox.Root>
                )}
                <div className="flex min-w-0 flex-col">
                  <span className="truncate text-sm font-medium">
                    {app.name}
                    {already && !outcome && (
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        Imported before
                      </span>
                    )}
                  </span>
                  <span className="truncate text-xs text-muted-foreground" title={app.path}>
                    {app.path}
                  </span>
                  {outcome && <OutcomeText outcome={outcome} />}
                </div>
              </li>
            );
          })}
        </ul>
        {!importing && (
          <label className="flex items-center justify-between gap-4 text-sm">
            <span>
              Start the apps that started with v0
              <span className="block text-xs text-muted-foreground">
                Otherwise they wait until you start them.
              </span>
            </span>
            <Switch checked={startApps} onCheckedChange={setStartApps} />
          </label>
        )}
        {data.skipped.length > 0 && !importing && (
          <Alert tone="warning">
            Some of v0’s data couldn’t be read: {data.skipped.join("; ")}.
          </Alert>
        )}
        {(run.error ?? dismiss.error) && <Alert tone="error">{run.error ?? dismiss.error}</Alert>}
      </div>
    </Dialog>
  );
}

function Status({
  outcome,
  active,
  picked,
}: {
  outcome: ImportOutcome | undefined;
  active: boolean;
  picked: boolean;
}) {
  const icon = "mt-0.5 size-4 shrink-0";
  if (!picked)
    return (
      <CircleMinusIcon className={`${icon} text-muted-foreground`} aria-label="Not imported" />
    );
  if (!outcome) {
    return active ? (
      <Loader2Icon
        className={`${icon} animate-spin text-muted-foreground`}
        aria-label="Importing"
      />
    ) : (
      <span className={icon} aria-label="Waiting" />
    );
  }
  if (outcome.status === "failed") {
    return (
      <CircleAlertIcon className={`${icon} text-destructive-foreground`} aria-label="Failed" />
    );
  }
  if (outcome.status === "skipped") {
    return <CircleMinusIcon className={`${icon} text-muted-foreground`} aria-label="Skipped" />;
  }
  return <CircleCheckIcon className={`${icon} text-success`} aria-label="Imported" />;
}

function OutcomeText({ outcome }: { outcome: ImportOutcome }) {
  const text = outcome.status === "imported" ? outcome.notes.join(". ") : outcome.why;
  if (!text) return null;
  return (
    <span
      className={
        outcome.status === "failed"
          ? "text-xs text-destructive-foreground"
          : "text-xs text-muted-foreground"
      }
    >
      {text}
    </span>
  );
}
