import { activeAppHostPattern, suggestedAppSubdomain, type Service } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { GlobeIcon, Settings2Icon } from "lucide-react";
import { Suspense } from "react";
import { Button, SettingsRow } from "../../../components/ui";
import { useRemote } from "../../../lib/state/remote";
import { workspaceDomainsAtom } from "../../settings/sections/remote-access";
import { openSettings } from "../../settings/settings-state";
import { useMe } from "../../workspace/use-me";
import { tunnelAtom } from "../atoms";
import { domainsAtom } from "../project/domains-panel";
import { closeAppSettings } from "./app-settings-state";

/**
 * Summary and shortcut to the app's Tunnel & Domains tab (plus workspace domain settings),
 * rendered inside App Settings → Running without layout shift.
 */
export function ExposureRow({
  connectionId,
  projectId,
  projectSlug,
  service,
}: {
  connectionId: string;
  projectId: string;
  projectSlug: string;
  service: Service;
}) {
  const { can } = useMe(connectionId);
  if (!can("EXPOSURE_VIEW")) return null;
  return (
    <Suspense
      fallback={
        <SettingsRow
          data-setting="public-access"
          title="Tunnel & domains"
          description="Checking tunnel and domain settings…"
        />
      }
    >
      <ExposureRowBody
        connectionId={connectionId}
        projectId={projectId}
        projectSlug={projectSlug}
        service={service}
        canManageWorkspace={can("MANAGE_WORKSPACE")}
      />
    </Suspense>
  );
}

function ExposureRowBody({
  connectionId,
  projectId,
  projectSlug,
  service,
  canManageWorkspace,
}: {
  connectionId: string;
  projectId: string;
  projectSlug: string;
  service: Service;
  canManageWorkspace: boolean;
}) {
  const navigate = useNavigate();
  const tunnel = useRemote(tunnelAtom(`${connectionId}:${service.id}`));
  const domains = useRemote(domainsAtom(`${connectionId}:${service.id}`));
  const workspaceDomains = useRemote(workspaceDomainsAtom(connectionId));
  const subdomains = workspaceDomains.subdomains;

  const openTunnelTab = () => {
    closeAppSettings();
    void navigate({
      to: "/w/$connectionId/p/$projectId/tunnel",
      params: { connectionId, projectId },
    });
  };

  const parts: string[] = [];
  if (tunnel.state === "online" && tunnel.publicUrl) {
    parts.push(`Tunnel online at ${tunnel.publicUrl.replace(/^https:\/\//, "")}`);
  } else if (tunnel.state === "starting" || tunnel.state === "installing") {
    parts.push("Tunnel starting");
  } else if (tunnel.configured && tunnel.hostname) {
    parts.push(`Saved tunnel: ${tunnel.hostname}`);
  } else {
    parts.push("Tunnel offline");
  }

  if (domains.length > 0) {
    const shown = domains
      .slice(0, 2)
      .map((d) => d.hostname)
      .join(", ");
    parts.push(
      domains.length > 2 ? `Domains: ${shown} +${domains.length - 2}` : `Domain: ${shown}`,
    );
  } else if (subdomains) {
    const suggested = suggestedAppSubdomain(subdomains, projectSlug);
    parts.push(
      suggested
        ? `Workspace pattern ${activeAppHostPattern(subdomains)} (suggested: ${suggested})`
        : `Workspace pattern ${activeAppHostPattern(subdomains)}`,
    );
  }

  return (
    <SettingsRow
      data-setting="public-access"
      title="Tunnel & domains"
      description={parts.join(" · ")}
      control={
        <div className="flex flex-wrap items-center gap-1.5">
          {canManageWorkspace && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                closeAppSettings();
                openSettings("remote-access", subdomains ? "remote-subdomains" : "remote-tunnel");
              }}
            >
              <Settings2Icon />
              Workspace domains
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={openTunnelTab}>
            <GlobeIcon />
            Open Tunnel &amp; Domains
          </Button>
        </div>
      }
    />
  );
}
