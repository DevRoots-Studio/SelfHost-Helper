import path from "node:path";
import { ORPCError } from "@orpc/server";
import {
  DEFAULT_DOMAIN_SETTINGS,
  DomainSettingsSchema,
  activeAppHostPattern,
  reservedEngineSubdomain,
  type Domain,
  type DomainSettings,
  type DomainsState,
  type ResolvedSubdomains,
} from "@selfhost/contracts";
import {
  domainQueries,
  identityQueries,
  projectQueries,
  uuidv7,
  type DomainRow,
  type Store,
} from "@selfhost/db";
import type { Caller } from "../../gateway/access.js";
import { caddyConfig, normalizeHostname, type DomainRoute } from "./caddy-config.js";
import { CADDY_VERSION } from "./caddy-install.js";
import type { CaddyProcess } from "./caddy-process.js";
import { domainStatus } from "./domain-status.js";

/** Apps' domains, served by Caddy with automatic HTTPS (ADR-0025, ADR-0052). */
export class DomainsService {
  readonly #q;
  constructor(
    private readonly o: {
      store: Store;
      caddy: CaddyProcess;
      dataDir: string;
      now?: () => number;
      reservedSubdomains?: () => ResolvedSubdomains | null;
    },
  ) {
    this.#q = domainQueries(o.store.t);
  }

  async #service(caller: Caller, id: string) {
    const service = await this.o.store.run((db) =>
      projectQueries(this.o.store.t).getService(db, caller.workspaceId, id),
    );
    if (!service) throw new ORPCError("NOT_FOUND", { message: "App not found" });
    return service;
  }

  #view(row: DomainRow): Domain {
    const status = domainStatus(
      row.hostname,
      { state: this.o.caddy.state, error: this.o.caddy.error },
      this.o.caddy.log,
    );
    return { id: row.id, serviceId: row.serviceId, hostname: row.hostname, ...status };
  }

  async list(caller: Caller, serviceId: string): Promise<Domain[]> {
    await this.#service(caller, serviceId);
    const rows = await this.o.store.run((db) => this.#q.list(db, caller.workspaceId));
    return rows.filter((r) => r.serviceId === serviceId).map((r) => this.#view(r));
  }

  async add(caller: Caller, serviceId: string, input: string): Promise<Domain> {
    const service = await this.#service(caller, serviceId);
    const hostname = normalizeHostname(input);
    if (!hostname) {
      throw new ORPCError("BAD_REQUEST", {
        message: "That isn't a domain name. Use one like app.example.com.",
      });
    }
    if (service.port === null) {
      throw new ORPCError("PRECONDITION_FAILED", {
        message: "This app doesn't answer on a port, so there's nothing for a domain to show.",
      });
    }
    const subdomains = this.o.reservedSubdomains?.();
    const reserved = reservedEngineSubdomain(hostname, subdomains);
    if (reserved) {
      const suggestion = subdomains
        ? ` Use a hostname matching ${activeAppHostPattern(subdomains)} instead.`
        : " Use a hostname under your apps subdomain instead.";
      throw new ORPCError("CONFLICT", {
        message: `${hostname} is reserved by the engine (${reserved} subdomain).${suggestion}`,
      });
    }
    const taken = await this.o.store.run((db) => this.#q.byHostname(db, hostname));
    if (taken) {
      throw new ORPCError("CONFLICT", {
        message:
          taken.serviceId === serviceId
            ? "This app already has that domain."
            : "Another app already uses that domain.",
      });
    }
    const row: DomainRow = {
      id: uuidv7(),
      workspaceId: caller.workspaceId,
      serviceId,
      hostname,
      createdAt: this.o.now?.() ?? Date.now(),
    };
    await this.o.store.run((db) => this.#q.insert(db, row));
    await this.apply();
    return this.#view(row);
  }

  async remove(caller: Caller, serviceId: string, domainId: string): Promise<{ id: string }> {
    await this.#service(caller, serviceId);
    const row = await this.o.store.run((db) => this.#q.get(db, caller.workspaceId, domainId));
    if (!row || row.serviceId !== serviceId)
      throw new ORPCError("NOT_FOUND", { message: "Domain not found" });
    await this.o.store.run((db) => this.#q.remove(db, caller.workspaceId, domainId));
    await this.apply();
    return { id: domainId };
  }

  async #settings(): Promise<DomainSettings> {
    const ws = await this.o.store.run((db) => identityQueries(this.o.store.t).getWorkspace(db));
    const parsed = DomainSettingsSchema.safeParse(
      (ws?.settings as { domains?: unknown } | undefined)?.domains,
    );
    return parsed.success ? parsed.data : DEFAULT_DOMAIN_SETTINGS;
  }

  async state(): Promise<DomainsState> {
    return {
      settings: await this.#settings(),
      caddy: { state: this.o.caddy.state, error: this.o.caddy.error, version: CADDY_VERSION },
    };
  }

  async setSettings(settings: DomainSettings): Promise<DomainsState> {
    await this.o.store.tx(async (db) => {
      const q = identityQueries(this.o.store.t);
      const ws = await q.getWorkspace(db);
      if (ws) await q.setWorkspaceSettings(db, ws.id, { ...ws.settings, domains: settings });
    });
    await this.apply();
    return this.state();
  }

  /** Rebuild Caddy's configuration from every domain; stop it when there are none. */
  async apply(): Promise<void> {
    const ws = await this.o.store.run((db) => identityQueries(this.o.store.t).getWorkspace(db));
    if (!ws) return;
    const [rows, services] = await this.o.store.run(async (db) => [
      await this.#q.list(db, ws.id),
      await projectQueries(this.o.store.t).listServices(db, ws.id),
    ]);
    const portOf = new Map(services.map((s) => [s.id, s.port]));
    const routes: DomainRoute[] = rows.flatMap((r) => {
      const port = portOf.get(r.serviceId);
      return port ? [{ hostname: r.hostname, port }] : [];
    });
    const config = routes.length
      ? caddyConfig({
          routes,
          settings: await this.#settings(),
          storageDir: path.join(this.o.dataDir, "caddy", "data"),
        })
      : null;
    await this.o.caddy.apply(config);
  }

  /** Removed apps take their domains with them. */
  async forget(serviceIds: readonly string[]): Promise<void> {
    for (const id of serviceIds) await this.o.store.run((db) => this.#q.forgetService(db, id));
    await this.apply();
  }
}
