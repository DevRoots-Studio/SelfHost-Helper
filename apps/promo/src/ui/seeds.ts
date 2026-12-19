import { connectionsAtom } from "@app/lib/broker/atoms";
import { projectsAtom } from "@app/features/projects/atoms";
import { categoriesAtom } from "@app/features/shell/sidebar-state";
import { meAtom } from "@app/features/workspace/atoms";
import type { Project } from "@selfhost/contracts";
import { WORKSPACE, connections, me } from "../mock/data";
import { answered, type Seed } from "./app-stage";

/** What every screen reads: who's signed in, the workspace, and its apps. */
export function workspaceSeeds(projects: Project[]): Seed[] {
  return [
    answered(meAtom(WORKSPACE), me),
    answered(connectionsAtom, connections as never),
    answered(categoriesAtom(WORKSPACE), []),
    answered(projectsAtom(WORKSPACE), projects),
  ];
}
