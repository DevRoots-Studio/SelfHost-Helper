import type { Domain, Service, TunnelStatus } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { GlobeIcon, UsersIcon } from "lucide-react";
import { Button } from "../../../../../components/ui";
import { useRemote } from "../../../../../lib/state/remote";
import { tunnelAtom } from "../../../atoms";
import { domainsAtom } from "../../domains-panel";
import { Address } from "./address";
import { publicLink } from "./link-state";
import { Stop } from "./stop";

const DOMAIN: Record<Domain["state"], string> = {
  secure: "Your domain",
  waiting: "Getting a certificate",
  error: "This domain isn't working",
  off: "This domain is off",
};

const TUNNEL: Record<TunnelStatus["state"], string> = {
  online: "Cloudflare tunnel",
  installing: "Getting cloudflared",
  starting: "Connecting to Cloudflare",
  failed: "Couldn't connect to Cloudflare",
  off: "",
};

/** Where people elsewhere come in: the app's public addresses, or the way to get one. */
export function InternetStop({
  connectionId,
  projectId,
  service,
}: {
  connectionId: string;
  projectId: string;
  service: Service;
}) {
  const key = `${connectionId}:${service.id}` as const;
  const tunnel = useRemote(tunnelAtom(key));
  const domains = useRemote(domainsAtom(key));
  const state = publicLink(domains, tunnel);
  const running = service.status === "running";
  const down = "Visitors see an error while the app isn't running";
  const tunnelLink = (
    <Link to="/w/$connectionId/p/$projectId/tunnel" params={{ connectionId, projectId }} />
  );
  return (
    <Stop
      icon={<UsersIcon />}
      label="Anyone on the internet"
      state={state}
      wire={{ state, flowing: running }}
    >
      {domains.map((d) => (
        <Address
          key={d.id}
          url={`https://${d.hostname}`}
          note={d.state === "secure" && !running ? down : DOMAIN[d.state]}
          open={d.state === "secure"}
        />
      ))}
      {tunnel.state !== "off" &&
        (tunnel.publicUrl ? (
          <Address
            url={tunnel.publicUrl}
            note={
              tunnel.state !== "online"
                ? TUNNEL[tunnel.state]
                : !running
                  ? down
                  : tunnel.kind === "quick"
                    ? "Quick link"
                    : TUNNEL.online
            }
            open={tunnel.state === "online"}
          />
        ) : (
          <>
            <p className="text-base">{TUNNEL[tunnel.state]}</p>
            <Button variant="outline" size="sm" className="self-start" render={tunnelLink}>
              See tunnel
            </Button>
          </>
        ))}
      {tunnel.state === "off" && domains.length === 0 && (
        <>
          <p className="text-base">Can't reach it yet</p>
          <Button variant="outline" size="sm" className="mt-1 self-start" render={tunnelLink}>
            <GlobeIcon />
            Put it online
          </Button>
        </>
      )}
    </Stop>
  );
}
