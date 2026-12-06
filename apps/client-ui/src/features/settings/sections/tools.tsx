import type { CapabilityInfo, FeatureStatus, FixAction, Toolchain } from "@selfhost/contracts";
import { ExternalLinkIcon, RotateCwIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  Alert,
  Badge,
  Button,
  SettingsRow,
  SettingsSection,
  SwapLabel,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { toolchainAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-dialog";

const FEATURE_STATE: Record<
  FeatureStatus["state"],
  { label: string; variant: "success" | "warning" | "outline" }
> = {
  ready: { label: "Ready", variant: "success" },
  degraded: { label: "Partly", variant: "warning" },
  unavailable: { label: "Not available", variant: "outline" },
};

const TOOL_STATE: Record<
  CapabilityInfo["state"],
  { label: string; variant: "success" | "warning" | "outline" | "destructive" }
> = {
  available: { label: "Installed", variant: "success" },
  degraded: { label: "Needs attention", variant: "warning" },
  missing: { label: "Not installed", variant: "outline" },
  error: { label: "Problem", variant: "destructive" },
};

/** Plain words for a fix the engine suggests; docs open in the browser. */
function Fix({ fix }: { fix: FixAction }) {
  switch (fix.kind) {
    case "open-docs":
      return (
        <Button
          variant="outline"
          size="sm"
          render={<a href={fix.url} target="_blank" rel="noreferrer" />}
        >
          How to install
          <ExternalLinkIcon />
        </Button>
      );
    case "install-managed":
      return <Hint>Installed by SelfHost Helper when an app needs it.</Hint>;
    case "start-service":
      return (
        <Hint>Start {fix.service === "docker" ? "Docker" : fix.service}, then check again.</Hint>
      );
    case "sign-in":
      return (
        <Hint>
          Sign in on that computer
          {fix.provider === "github" && (
            <>
              {" "}
              with <code className="font-mono">gh auth login</code>
            </>
          )}
          .
        </Hint>
      );
    case "configure":
      return <Hint>Change {fix.setting} in the engine's settings.</Hint>;
  }
}

const Hint = ({ children }: { children: ReactNode }) => (
  <span className="text-xs text-muted-foreground">{children}</span>
);

function checkedAgo(at: number | null): string {
  if (at === null) return "Checking…";
  const seconds = Math.round((Date.now() - at) / 1000);
  if (seconds < 60) return "Checked just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `Checked ${minutes} min ago`;
  return `Checked at ${new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

/**
 * What the engine's computer has (10-toolchain): features first (what you can do), then the tools
 * behind them, with a way to fix what's missing. "Check again" after installing something.
 */
export function ToolsSettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  const toolchain = useRemote(toolchainAtom(connectionId));
  const check = useAction(async () => {
    await (await daemon(connectionId)).toolchain.refresh();
    refresh(toolchainAtom(connectionId));
  });
  if (!can("VIEW_WORKSPACE")) {
    return (
      <SettingsPage>
        <Alert>You don't have permission to see this computer's tools.</Alert>
      </SettingsPage>
    );
  }
  const byId = new Map(toolchain.capabilities.map((c) => [c.id, c]));

  return (
    <SettingsPage>
      <div className="flex items-center justify-between gap-3 px-1">
        <span className="text-xs text-muted-foreground">{checkedAgo(toolchain.checkedAt)}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void check.run()}
          disabled={check.pending}
        >
          <RotateCwIcon className={check.pending ? "animate-spin" : undefined} />
          <SwapLabel
            show={check.pending ? "Checking…" : "Check again"}
            all={["Check again", "Checking…"]}
          />
        </Button>
      </div>
      {check.error && <Alert tone="error">{check.error}</Alert>}
      <SettingsSection data-setting="features" title="What works here">
        {toolchain.features.map((f) => (
          <FeatureRow key={f.id} feature={f} byId={byId} />
        ))}
      </SettingsSection>
      <SettingsSection data-setting="tools" title="Installed tools">
        {sortTools(toolchain).map((c) => (
          <SettingsRow
            key={c.id}
            title={c.label}
            description={
              <span className="flex flex-col gap-1">
                <span>
                  {[
                    c.version && `Version ${c.version}`,
                    c.source === "managed" && "Installed by SelfHost Helper",
                    c.detail,
                  ]
                    .filter(Boolean)
                    .join(" · ") || (c.state === "missing" ? "Not found on this computer" : "")}
                </span>
                {c.path && <span className="font-mono text-[11px] break-all">{c.path}</span>}
                {c.state !== "available" && c.fixes.length > 0 && (
                  <span className="flex flex-wrap items-center gap-2 pt-1">
                    {c.fixes.map((fix, i) => (
                      <Fix key={i} fix={fix} />
                    ))}
                  </span>
                )}
              </span>
            }
            control={
              <Badge variant={TOOL_STATE[c.state].variant}>{TOOL_STATE[c.state].label}</Badge>
            }
          />
        ))}
      </SettingsSection>
    </SettingsPage>
  );
}

function FeatureRow({
  feature,
  byId,
}: {
  feature: FeatureStatus;
  byId: Map<string, CapabilityInfo>;
}) {
  const missing = feature.missing.map((id) => byId.get(id)?.label ?? id);
  const state = FEATURE_STATE[feature.state];
  return (
    <SettingsRow
      title={feature.label}
      description={
        feature.state === "ready" ? undefined : (
          <span className="flex flex-col gap-1">
            <span>
              {feature.state === "unavailable" ? "Needs " : "Works without "}
              {missing.join(", ")}
              {feature.state === "unavailable" ? "." : ", with less."}
            </span>
            {feature.fixes.length > 0 && (
              <span className="flex flex-wrap items-center gap-2 pt-1">
                {feature.fixes.map((fix, i) => (
                  <Fix key={i} fix={fix} />
                ))}
              </span>
            )}
          </span>
        )
      }
      control={<Badge variant={state.variant}>{state.label}</Badge>}
    />
  );
}

/** Installed first, then by name: what you have is what you look for most. */
function sortTools(toolchain: Toolchain): CapabilityInfo[] {
  const rank = { available: 0, degraded: 1, error: 2, missing: 3 } as const;
  return [...toolchain.capabilities].sort(
    (a, b) => rank[a.state] - rank[b.state] || a.label.localeCompare(b.label),
  );
}
