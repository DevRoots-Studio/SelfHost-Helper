import type { Domain, Service, TunnelStatus } from "@selfhost/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { useConnection } from "../../lib/broker/atoms";
import type { Remote } from "../../lib/state/remote";
import { useMe } from "../workspace/use-me";
import { domainsAtom, tunnelAtom } from "./atoms";

const NOTHING: Remote<never> = Atom.make(() => AsyncResult.initial<never, unknown>());

const valueOf = <T>(result: AsyncResult.AsyncResult<T, unknown>): T | undefined =>
  AsyncResult.isSuccess(result) ? result.value : undefined;

/** The app's address on the internet: its own domain first, then its tunnel. */
export function publicUrl(
  domains: readonly Domain[] = [],
  tunnel?: Pick<TunnelStatus, "state" | "publicUrl">,
): string | null {
  const domain = domains.find((d) => d.state === "secure");
  if (domain) return `https://${domain.hostname}`;
  return tunnel?.state === "online" ? (tunnel.publicUrl ?? null) : null;
}

/** Whether the workspace's engine runs on this very computer. */
export function useIsLocal(connectionId: string): boolean {
  return useConnection(connectionId)?.kind === "local";
}

/**
 * Where this device can open a running app, or null. `service.url` is an address on the engine's
 * own computer; from any other device only a public address leads to the app.
 */
export function useAppUrl(connectionId: string, service: Service | undefined): string | null {
  const local = useIsLocal(connectionId);
  const { can } = useMe(connectionId);
  const running = service?.status === "running" && service.url !== null;
  const ask = running && !local && can("EXPOSURE_VIEW");
  const key = `${connectionId}:${service?.id ?? ""}` as const;
  const domains = valueOf(useAtomValue(ask ? domainsAtom(key) : NOTHING));
  const tunnel = valueOf(useAtomValue(ask ? tunnelAtom(key) : NOTHING));
  if (!running) return null;
  return local ? service.url : publicUrl(domains, tunnel);
}
