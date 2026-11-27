import net from "node:net";

/** Host ports handed to apps. Away from common dev ports (3000, 5173, 8080 …). */
export const PORT_RANGE = { first: 41000, last: 41999 } as const;

/** Whether nothing listens on `port` on this host right now. */
export function isPortFree(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/**
 * The first port in the range that no service owns and nothing is bound to. The database's
 * unique index on services.port settles races between two allocations.
 */
export async function allocatePort(
  taken: Iterable<number>,
  probe: (port: number) => Promise<boolean> = isPortFree,
  range: { first: number; last: number } = PORT_RANGE,
): Promise<number> {
  const used = new Set(taken);
  for (let port = range.first; port <= range.last; port++) {
    if (!used.has(port) && (await probe(port))) return port;
  }
  throw new Error("No free port left for apps on this computer");
}
