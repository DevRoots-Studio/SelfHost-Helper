import { RegistryContext } from "@effect/atom-react";
import { TooltipProvider } from "@app/components/ui";
import { HomePage } from "@app/features/projects/home/home-page";
import { OverviewTab } from "@app/features/projects/project/overview-tab";
import { ProjectLayout } from "@app/features/projects/project/project-layout";
import { TunnelTab } from "@app/features/projects/project/tunnel-tab";
import {
  Outlet,
  RouterContextProvider,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import type { Atom } from "effect/reactivity";
import {
  Suspense,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useCurrentFrame, useDelayRender } from "remotion";
import { Shell } from "./shell";

export type Seed = readonly [Atom.Atom<unknown>, unknown];

/** Seed a `remote()` atom, as if the engine had just answered with `value`. */
export function answered<T>(atom: Atom.Atom<AsyncResult.AsyncResult<T, unknown>>, value: T): Seed {
  return [atom, AsyncResult.success(value)];
}

/** Seed an atom that holds a plain value. */
export function holds<T>(atom: Atom.Atom<T>, value: T): Seed {
  return [atom, value];
}

const PageShown = createContext<() => void>(() => {});

/**
 * Beside each page, in its Suspense boundary: its effect runs once the page is really on screen,
 * which is when the frame may be taken.
 */
function Shown() {
  const shown = useContext(PageShown);
  useLayoutEffect(() => shown(), [shown]);
  return null;
}

// The client's routes, down to the ones the video shows, with the same paths so its links resolve.
const root = createRootRoute({ component: Outlet });
const workspace = createRoute({
  getParentRoute: () => root,
  path: "/w/$connectionId",
  component: function Workspace() {
    const { connectionId } = workspace.useParams();
    return (
      <Shell connectionId={connectionId}>
        <Outlet />
      </Shell>
    );
  },
});
const home = createRoute({
  getParentRoute: () => workspace,
  path: "/",
  component: function Home() {
    return (
      <>
        <HomePage {...home.useParams()} />
        <Shown />
      </>
    );
  },
});
const project = createRoute({
  getParentRoute: () => workspace,
  path: "/p/$projectId",
  component: function Project() {
    return <ProjectLayout {...project.useParams()} />;
  },
});
const overview = createRoute({
  getParentRoute: () => project,
  path: "/",
  component: function Overview() {
    return (
      <>
        <OverviewTab {...overview.useParams()} />
        <Shown />
      </>
    );
  },
});
const tunnel = createRoute({
  getParentRoute: () => project,
  path: "/tunnel",
  component: function Tunnel() {
    return (
      <>
        <TunnelTab {...tunnel.useParams()} />
        <Shown />
      </>
    );
  },
});
const tab = (path: string) => createRoute({ getParentRoute: () => project, path });
const routeTree = root.addChildren([
  workspace.addChildren([
    home,
    project.addChildren([
      overview,
      tunnel,
      tab("/console"),
      tab("/code"),
      tab("/git"),
      tab("/deployments"),
    ]),
  ]),
]);

export const WINDOW = { width: 1280, height: 760 };

/** A registry holding `seeds`. */
function useSeeded(seeds: readonly Seed[]) {
  // Seeds are kept though nothing reads them yet: a registry drops idle atoms at once by default,
  // which is before the router has mounted the page.
  const registry = useMemo(
    () => AtomRegistry.make({ initialValues: seeds, defaultIdleTTL: 3_600_000 }),
    [seeds],
  );
  useEffect(() => () => void setTimeout(() => registry.dispose()), [registry]);
  return registry;
}

/** The client's look, with its spinners and pulses drawn from the frame. */
function Surface({ style, children }: { style?: CSSProperties; children: ReactNode }) {
  const frame = useCurrentFrame();
  return (
    <div
      className="promo-ui overflow-hidden bg-background text-foreground"
      style={
        {
          "--promo-spin": `${frame * 12}deg`,
          "--promo-pulse": 0.75 + 0.25 * Math.cos(frame / 5),
          ...style,
        } as CSSProperties
      }
    >
      {children}
    </div>
  );
}

/**
 * The client's window at `path`, showing exactly `seeds`. The real pages run inside it; the data
 * is a function of the frame, so a scene tells its story by passing different seeds. Keep `seeds`
 * the same array while nothing changes.
 */
export function AppStage({
  path,
  seeds,
  style,
}: {
  path: string;
  seeds: readonly Seed[];
  style?: CSSProperties;
}) {
  const { delayRender, continueRender } = useDelayRender();
  const [router] = useState(() =>
    createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) }),
  );
  const [handle] = useState(() => delayRender(`Opening ${path}`));
  const shown = useMemo(() => () => continueRender(handle), [continueRender, handle]);
  const registry = useSeeded(seeds);

  return (
    <Surface style={{ ...WINDOW, ...style }}>
      <PageShown value={shown}>
        <RegistryContext value={registry}>
          <TooltipProvider>
            <Suspense fallback={null}>
              <RouterProvider router={router} />
            </Suspense>
          </TooltipProvider>
        </RegistryContext>
      </PageShown>
    </Surface>
  );
}

const offscreen = createRouter({ routeTree, history: createMemoryHistory() });

/** A piece of the client on its own (a dialog's inside), with the same data and links around it. */
export function PartStage({
  seeds,
  style,
  children,
}: {
  seeds: readonly Seed[];
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <Surface style={style}>
      <RegistryContext value={useSeeded(seeds)}>
        <TooltipProvider>
          <RouterContextProvider router={offscreen}>{children}</RouterContextProvider>
        </TooltipProvider>
      </RegistryContext>
    </Surface>
  );
}
