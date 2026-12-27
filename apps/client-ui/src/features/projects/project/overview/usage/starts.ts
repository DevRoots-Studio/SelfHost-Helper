import type { Deployment, DeploymentState } from "@selfhost/contracts";
import { count } from "../../../../../lib/count";

/** How a start of the app went, whatever happened to it afterwards. */
export type StartResult = "worked" | "live" | "failed" | "going";

export function startResult(state: DeploymentState): StartResult {
  switch (state) {
    case "running":
      return "live";
    case "failed":
    case "crashed":
      return "failed";
    case "queued":
    case "preparing":
    case "building":
    case "starting":
      return "going";
    default:
      return "worked";
  }
}

/** "The last 8 starts all worked", "2 of the last 8 starts failed or crashed". */
export function startsSummary(starts: readonly Pick<Deployment, "state">[]): string {
  const done = starts.filter((d) => startResult(d.state) !== "going");
  const failed = done.filter((d) => startResult(d.state) === "failed").length;
  if (done.length === 0) return "Its first start is under way";
  if (done.length === 1)
    return failed ? "Its only start so far failed" : "Started once, and it worked";
  return failed === 0
    ? `The last ${count(done.length, "start", "starts")} all worked`
    : `${failed} of the last ${count(done.length, "start", "starts")} failed or crashed`;
}
