import { createORPCClient } from "@orpc/client";
import type { ContractRouterClient } from "@orpc/contract";
import type { JsonifiedClient } from "@orpc/openapi-client";
import { OpenAPILink } from "@orpc/openapi-client/fetch";
import { contract, type DaemonContract } from "@selfhost/contracts";

/** Fully typed client for one daemon. */
export type DaemonClient = JsonifiedClient<ContractRouterClient<DaemonContract>>;

export interface DaemonClientOptions {
  /** Base URL of the daemon API, e.g. `https://vps.example.com:7420/api`. */
  url: string;
  /**
   * Transport override. The Electron connection broker supplies its own fetch to reach
   * local daemons over named pipes / unix sockets and to pin TLS certificates (04-client).
   */
  fetch?: typeof globalThis.fetch;
  /** Extra headers per request (e.g. the short-lived access token). */
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
}

export function createDaemonClient(options: DaemonClientOptions): DaemonClient {
  const customFetch = options.fetch;
  const link = new OpenAPILink(contract, {
    url: options.url,
    ...(options.headers ? { headers: options.headers } : {}),
    ...(customFetch ? { fetch: (request: Request) => customFetch(request) } : {}),
  });
  return createORPCClient(link);
}
