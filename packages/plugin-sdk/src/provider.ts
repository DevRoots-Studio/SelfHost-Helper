import type { CapabilityRequirements } from "./capabilities.js";

export type ProviderKind = "exposure" | "git-host" | "notifications" | "exporter";

/**
 * Integrations that expose or connect apps: tunnels, domains/TLS (Caddy), git hosts,
 * notifications, observability exporters (ADR-0011). Kind-specific interfaces build on this.
 */
export interface Provider extends CapabilityRequirements {
  id: string;
  kind: ProviderKind;
  displayName: string;
}
