/** Resolve user-friendly names, slugs, or IDs into daemon entities. */
import type { DaemonClient } from "@selfhost/client-sdk";
import type { Category, Domain, Member, Project, Role, Service } from "@selfhost/contracts";
import { UsageError } from "./args.js";

export interface ResolvedApp {
  project: Project;
  service: Service;
}

/**
 * Find a project by ID, slug, exact name (case-insensitive), or unique prefix.
 * Also matches if the caller passed a service ID directly.
 */
export function matchProject(projects: readonly Project[], query: string): Project {
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();

  const exactId = projects.find(
    (p) => p.id === trimmed || p.services.some((s) => s.id === trimmed),
  );
  if (exactId) return exactId;

  const exactSlug = projects.find((p) => p.slug.toLowerCase() === lower);
  if (exactSlug) return exactSlug;

  const exactName = projects.find((p) => p.name.toLowerCase() === lower);
  if (exactName) return exactName;

  const prefix = projects.filter(
    (p) =>
      p.id.startsWith(trimmed) ||
      p.slug.toLowerCase().startsWith(lower) ||
      p.name.toLowerCase().startsWith(lower),
  );
  if (prefix.length === 1) return prefix[0]!;
  if (prefix.length > 1) {
    const names = prefix.map((p) => `${p.name} (${p.slug})`).join(", ");
    throw new UsageError(`"${query}" matches more than one app: ${names}. Be more specific.`);
  }
  throw new UsageError(`App "${query}" was not found. Run "selfhost apps list" to see your apps.`);
}

/**
 * Resolve `<app>` (optionally `app/service` or `--service <name|id>`) to its project and primary
 * service.
 */
export async function resolveApp(
  client: DaemonClient,
  query: string,
  serviceSelector?: string,
): Promise<ResolvedApp> {
  const projects = await client.projects.list();

  // Support `project/service` syntax when serviceSelector wasn't explicitly passed.
  let projectQuery = query;
  let svcQuery = serviceSelector;
  if (!svcQuery && query.includes("/")) {
    const slash = query.indexOf("/");
    projectQuery = query.slice(0, slash);
    svcQuery = query.slice(slash + 1);
  }

  const project = matchProject(projects, projectQuery);
  if (project.services.length === 0) {
    throw new UsageError(`App "${project.name}" has no services.`);
  }

  // If the caller gave a service ID directly, return that exact service.
  const directService = project.services.find((s) => s.id === query.trim());
  if (directService) return { project, service: directService };

  if (!svcQuery) {
    return { project, service: project.services[0]! };
  }

  const lower = svcQuery.trim().toLowerCase();
  const matched =
    project.services.find((s) => s.id === svcQuery.trim()) ??
    project.services.find((s) => s.name.toLowerCase() === lower);
  if (!matched) {
    const names = project.services.map((s) => s.name).join(", ");
    throw new UsageError(
      `Service "${svcQuery}" was not found in "${project.name}" (available: ${names}).`,
    );
  }
  return { project, service: matched };
}

export async function resolveProject(client: DaemonClient, query: string): Promise<Project> {
  const projects = await client.projects.list();
  return matchProject(projects, query);
}

export function matchByNameOrId<T extends { id: string; name: string }>(
  items: readonly T[],
  query: string,
  kind: string,
): T {
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();
  const exact =
    items.find((i) => i.id === trimmed) ?? items.find((i) => i.name.toLowerCase() === lower);
  if (exact) return exact;
  const prefix = items.filter(
    (i) => i.id.startsWith(trimmed) || i.name.toLowerCase().startsWith(lower),
  );
  if (prefix.length === 1) return prefix[0]!;
  if (prefix.length > 1) {
    throw new UsageError(
      `"${query}" matches more than one ${kind}: ${prefix.map((i) => i.name).join(", ")}.`,
    );
  }
  throw new UsageError(`${kind[0]!.toUpperCase()}${kind.slice(1)} "${query}" was not found.`);
}

export async function resolveCategory(client: DaemonClient, query: string): Promise<Category> {
  const list = await client.categories.list();
  return matchByNameOrId(list, query, "group");
}

export async function resolveRole(client: DaemonClient, query: string): Promise<Role> {
  const list = await client.roles.list();
  return matchByNameOrId(list, query, "role");
}

export async function resolveMember(client: DaemonClient, query: string): Promise<Member> {
  const list = await client.members.list();
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();
  const exact =
    list.find((m) => m.id === trimmed) ?? list.find((m) => m.displayName.toLowerCase() === lower);
  if (exact) return exact;
  const prefix = list.filter(
    (m) => m.id.startsWith(trimmed) || m.displayName.toLowerCase().startsWith(lower),
  );
  if (prefix.length === 1) return prefix[0]!;
  if (prefix.length > 1) {
    throw new UsageError(
      `"${query}" matches more than one member: ${prefix.map((m) => m.displayName).join(", ")}.`,
    );
  }
  throw new UsageError(`Member "${query}" was not found.`);
}

export async function resolveDomain(
  client: DaemonClient,
  serviceId: string,
  query: string,
): Promise<Domain> {
  const list = await client.domains.list({ id: serviceId });
  const trimmed = query.trim().toLowerCase();
  const matched = list.find((d) => d.id === query.trim() || d.hostname.toLowerCase() === trimmed);
  if (!matched) throw new UsageError(`Domain "${query}" was not found on this app.`);
  return matched;
}
