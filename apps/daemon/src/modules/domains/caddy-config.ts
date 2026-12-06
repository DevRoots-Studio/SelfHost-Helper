/** A domain and the local port of the app it serves. */
export interface DomainRoute {
  hostname: string;
  port: number;
}

export interface CaddySettings {
  httpPort: number;
  httpsPort: number;
  /** For the certificate authority's expiry notices; optional. */
  email: string | null;
}

/**
 * Caddy's whole configuration (JSON, ADR-0052): one HTTPS server with a route per domain to its
 * app on 127.0.0.1, automatic certificates (Let's Encrypt or ZeroSSL; Caddy's own CA for names
 * like `*.localhost`), HTTP redirected to HTTPS, the admin API off, and its data (certificates)
 * kept under the engine's data folder.
 */
export function caddyConfig(opts: {
  routes: readonly DomainRoute[];
  settings: CaddySettings;
  storageDir: string;
}) {
  const { httpPort, httpsPort, email } = opts.settings;
  return {
    admin: { disabled: true },
    storage: { module: "file_system", root: opts.storageDir },
    logging: { logs: { default: { level: "INFO", encoder: { format: "json" } } } },
    apps: {
      http: {
        http_port: httpPort,
        https_port: httpsPort,
        servers: {
          selfhost: {
            listen: [`:${httpsPort}`],
            routes: opts.routes.map((r) => ({
              match: [{ host: [r.hostname] }],
              handle: [
                {
                  handler: "reverse_proxy",
                  upstreams: [{ dial: `127.0.0.1:${r.port}` }],
                },
              ],
              terminal: true,
            })),
          },
        },
      },
      ...(email && {
        tls: {
          automation: {
            policies: [
              {
                issuers: [
                  { module: "acme", email },
                  { module: "zerossl", email },
                ],
              },
            ],
          },
        },
      }),
    },
  };
}

/** A hostname people can type: letters, digits and hyphens in dot-separated labels. */
export function normalizeHostname(input: string): string | null {
  const host = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/\.$/, "");
  const label = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
  const parts = host.split(".");
  if (host.length > 253 || parts.length < 2 || !parts.every((p) => label.test(p))) return null;
  if (/^\d+$/.test(parts.at(-1)!)) return null; // an IP address isn't a domain
  return host;
}
