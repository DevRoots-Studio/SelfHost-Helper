import type { CapabilityInfo, FeatureStatus, FixAction } from "@selfhost/contracts";

/** What a feature needs from the host (ADR-0015); plugins declare the same shape. */
export interface FeatureSpec {
  id: string;
  label: string;
  requires: readonly string[];
  optional?: readonly string[];
  /** Required capabilities the feature downloads itself on first use: missing ones don't block. */
  autoInstalls?: readonly string[];
}

export const FEATURES: readonly FeatureSpec[] = [
  {
    id: "apps.node",
    label: "Node.js apps",
    requires: ["runtime.node"],
    autoInstalls: ["runtime.node"],
  },
  {
    id: "tunnels.cloudflare",
    label: "Public links (Cloudflare tunnels)",
    requires: ["cloudflared"],
    autoInstalls: ["cloudflared"],
  },
  { id: "git", label: "Apps from Git", requires: ["git"] },
  // Without gh, GitHub works through its API after signing in in the app (10-toolchain).
  { id: "github", label: "GitHub", requires: ["git"], optional: ["gh.authenticated"] },
  { id: "docker", label: "Docker apps", requires: ["docker", "docker.engine"] },
  { id: "kubernetes", label: "Kubernetes", requires: ["kubectl", "k8s.context"] },
  { id: "search", label: "Fast search in files", requires: [], optional: ["ripgrep"] },
];

const usable = (c: CapabilityInfo | undefined) =>
  c?.state === "available" || c?.state === "degraded";

/** A feature's state from the capability map. */
export function featureStatus(
  feature: FeatureSpec,
  capabilities: ReadonlyMap<string, CapabilityInfo>,
): FeatureStatus {
  const blocking = feature.requires.filter(
    (id) => !usable(capabilities.get(id)) && !feature.autoInstalls?.includes(id),
  );
  const optional = (feature.optional ?? []).filter((id) => !usable(capabilities.get(id)));
  const degraded = feature.requires.some((id) => capabilities.get(id)?.state === "degraded");
  const missing = [...blocking, ...optional];
  const fixes: FixAction[] = [];
  const seen = new Set<string>();
  for (const id of missing) {
    for (const fix of capabilities.get(id)?.fixes ?? []) {
      const key = JSON.stringify(fix);
      if (!seen.has(key)) {
        seen.add(key);
        fixes.push(fix);
      }
    }
  }
  return {
    id: feature.id,
    label: feature.label,
    state: blocking.length ? "unavailable" : optional.length || degraded ? "degraded" : "ready",
    missing,
    fixes,
  };
}
