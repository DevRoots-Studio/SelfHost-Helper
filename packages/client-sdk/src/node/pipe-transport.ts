/** Pipe / unix-socket HTTP transport and the local daemon client (ADR-0010). */
import http from "node:http";
import os from "node:os";
import { localDaemonPipePath } from "@selfhost/contracts";
import { localPipeSecret } from "./pipe-secret.js";
import {
  createDaemonClient,
  type DaemonClient,
  type DaemonClientOptions,
} from "../daemon/client.js";
import { createNodeFetch } from "./node-fetch.js";

/** The local daemon's default pipe/socket on this machine (ADR-0010). */
export function defaultLocalPipePath(): string {
  return localDaemonPipePath({
    platform: process.platform,
    username: os.userInfo().username,
    runtimeDir: process.env.XDG_RUNTIME_DIR ?? os.tmpdir(),
    secret: localPipeSecret(),
  });
}

/** A `fetch` that sends HTTP over a named pipe (Windows) or unix socket. */
export function createPipeFetch(socketPath: string): typeof globalThis.fetch {
  return createNodeFetch(http.request, () => ({ socketPath }));
}

/** Typed client for the daemon on this machine, over its local pipe/socket. */
export function createLocalDaemonClient(
  socketPath: string = defaultLocalPipePath(),
  options: Pick<DaemonClientOptions, "headers"> = {},
): DaemonClient {
  // The host part is ignored by the pipe transport; it only has to be a valid URL.
  return createDaemonClient({
    ...options,
    url: "http://local-daemon",
    fetch: createPipeFetch(socketPath),
  });
}
