import type { Toolchain } from "@selfhost/contracts";
import type { DriverId } from "@selfhost/plugin-sdk";

/** Why a driver can't run apps on this computer, from the toolchain map; undefined when it can. */
export function driverProblem(id: DriverId, toolchain: Toolchain): string | undefined {
  if (id === "native") return undefined;
  if (id === "kubernetes") return "Running apps on Kubernetes isn't supported yet";
  const state = (capability: string) =>
    toolchain.capabilities.find((c) => c.id === capability)?.state;
  const usable = (capability: string) => {
    const s = state(capability);
    return s === "available" || s === "degraded";
  };
  if (!usable("docker")) {
    return "Docker isn't installed on this computer. Install Docker, or run this app natively.";
  }
  if (state("docker.engine") === "error") {
    const detail = toolchain.capabilities.find((c) => c.id === "docker.engine")?.detail;
    return detail ?? "Docker can't be used on this computer right now.";
  }
  if (!usable("docker.engine")) return "Docker isn't running. Start Docker, then deploy again.";
  return undefined;
}

/**
 * The problem from the current map, checking again when there is one: the user may have just
 * installed or started Docker.
 */
export async function currentDriverProblem(
  id: DriverId,
  toolchain: { get(): Promise<Toolchain>; refresh(): Promise<Toolchain> },
): Promise<string | undefined> {
  if (id === "native") return undefined;
  if (!driverProblem(id, await toolchain.get())) return undefined;
  return driverProblem(id, await toolchain.refresh());
}
