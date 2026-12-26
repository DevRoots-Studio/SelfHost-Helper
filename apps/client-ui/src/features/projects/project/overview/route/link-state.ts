import type { Domain, TunnelStatus } from "@selfhost/contracts";
import type { Tone } from "../../../status";

/** Whether one stop of the route gets through to the next. */
export type LinkState = "on" | "busy" | "broken" | "off";

/** From the internet to this computer: one address that works is enough. */
export function publicLink(
  domains: readonly Pick<Domain, "state">[],
  tunnel: Pick<TunnelStatus, "state">,
): LinkState {
  const has = (state: Domain["state"]) => domains.some((d) => d.state === state);
  if (has("secure") || tunnel.state === "online") return "on";
  if (has("waiting") || tunnel.state === "installing" || tunnel.state === "starting") return "busy";
  if (has("error") || tunnel.state === "failed") return "broken";
  return "off";
}

/** From this computer to the app, as its status tells it. */
export function appLink(tone: Tone): LinkState {
  const links: Record<Tone, LinkState> = {
    green: "on",
    amber: "on",
    blue: "busy",
    red: "broken",
    gray: "off",
  };
  return links[tone];
}
