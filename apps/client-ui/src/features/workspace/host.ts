import { useConnection } from "../../lib/broker/atoms";

/**
 * What to call the computer a workspace's engine runs on: "this computer" only makes sense when
 * it's the one in front of you, not from a phone or another computer.
 */
export function useHost(connectionId: string): { host: string; Host: string } {
  return useConnection(connectionId)?.kind === "local"
    ? { host: "this computer", Host: "This computer" }
    : { host: "the engine's computer", Host: "The engine's computer" };
}
