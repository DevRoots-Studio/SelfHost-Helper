import { HomePage } from "@app/features/projects/home/home-page";
import { CodeTab } from "@app/features/projects/project/code/code-tab";
import { ConsoleTab } from "@app/features/projects/project/console-tab";
import { DeploymentsTab } from "@app/features/projects/project/deployments-tab";
import { GitTab } from "@app/features/projects/project/git/git-tab";
import { OverviewTab } from "@app/features/projects/project/overview-tab";
import { ProjectLayout } from "@app/features/projects/project/project-layout";
import { TunnelTab } from "@app/features/projects/project/tunnel-tab";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { Suspense, useLayoutEffect, useState, type ComponentType } from "react";
import { useDelayRender } from "remotion";
import { WORKSPACE } from "../mock/data";
import { PartStage, WINDOW } from "../ui/app-stage";
import { Shell } from "../ui/shell";
import { seeds } from "./mock";

/** The client's screens the video shows, and the path of each. */
export const SCREENS = {
  home: "",
  overview: "/p/shop",
  console: "/p/shop/console",
  code: "/p/shop/code",
  git: "/p/shop/git",
  deployments: "/p/shop/deployments",
  tunnel: "/p/shop/tunnel",
} as const;
export type ScreenName = keyof typeof SCREENS;

const root = createRootRoute({ component: Outlet });
const workspace = createRoute({
  getParentRoute: () => root,
  path: "/w/$connectionId",
  component: () => (
    <Shell connectionId={WORKSPACE}>
      <Outlet />
    </Shell>
  ),
});
const home = createRoute({
  getParentRoute: () => workspace,
  path: "/",
  component: () => <HomePage connectionId={WORKSPACE} />,
});
const project = createRoute({
  getParentRoute: () => workspace,
  path: "/p/$projectId",
  component: () => <ProjectLayout connectionId={WORKSPACE} projectId="shop" />,
});
const tab = (path: string, Tab: ComponentType<{ connectionId: string; projectId: string }>) =>
  createRoute({
    getParentRoute: () => project,
    path,
    component: () => <Tab connectionId={WORKSPACE} projectId="shop" />,
  });
const routeTree = root.addChildren([
  workspace.addChildren([
    home,
    project.addChildren([
      tab("/", OverviewTab),
      tab("/console", ConsoleTab),
      tab("/code", CodeTab),
      tab("/git", GitTab),
      tab("/deployments", DeploymentsTab),
      tab("/tunnel", TunnelTab),
    ]),
  ]),
]);

/** Long enough for the editor to load its language and colour the code. */
const SETTLE_MS = 2500;

/**
 * One of the client's real screens, for `pnpm screens` to take a picture of. The video moves
 * dozens of these at once, so it shows the pictures.
 */
export function Screen({ name }: { name: ScreenName }) {
  const { delayRender, continueRender } = useDelayRender();
  const [handle] = useState(() => delayRender(`Opening ${name}`));
  const [router] = useState(() =>
    createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: [`/w/${WORKSPACE}${SCREENS[name]}`] }),
    }),
  );
  useLayoutEffect(() => {
    const timer = setTimeout(() => continueRender(handle), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [continueRender, handle]);
  return (
    <PartStage seeds={seeds} style={WINDOW}>
      <Suspense fallback={null}>
        <RouterProvider router={router} />
      </Suspense>
    </PartStage>
  );
}
