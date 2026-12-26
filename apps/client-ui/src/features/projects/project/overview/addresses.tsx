import type { Domain, Service, TunnelStatus } from "@selfhost/contracts";
import { Link } from "@tanstack/react-router";
import { CheckIcon, CopyIcon, ExternalLinkIcon, GlobeIcon } from "lucide-react";
import { Suspense, useState } from "react";
import { Button, Panel, Skeleton, Tooltip } from "../../../../components/ui";
import { cn } from "../../../../lib/cn";
import { useRemote } from "../../../../lib/state/remote";
import { tunnelAtom } from "../../atoms";
import { StatusDot, type Tone } from "../../status";
import { domainsAtom } from "../domains-panel";
import { PANEL } from "./layout";

interface Props {
  connectionId: string;
  projectId: string;
  service: Service;
}

/** Every address the app answers at, ready to open or copy, and the way to get a public one. */
export function Addresses({ showPublic, ...props }: Props & { showPublic: boolean }) {
  const { service } = props;
  const running = service.status === "running";
  return (
    <Panel title="Addresses" className={PANEL} bodyClassName="py-1">
      <ul className="flex flex-col divide-y divide-border/60">
        <Address
          url={service.url ?? `127.0.0.1:${service.port}`}
          where="This computer"
          tone={running ? "green" : "gray"}
          note={running ? undefined : "The app isn't running"}
          open={running && service.url !== null}
        />
        {showPublic && (
          <Suspense
            fallback={
              <li className="py-3">
                <Skeleton className="h-9" />
              </li>
            }
          >
            <PublicAddresses {...props} running={running} />
          </Suspense>
        )}
      </ul>
    </Panel>
  );
}

const DOMAIN: Record<Domain["state"], { tone: Tone; note?: string }> = {
  secure: { tone: "green" },
  waiting: { tone: "blue", note: "Getting a certificate" },
  error: { tone: "red", note: "Not working" },
  off: { tone: "gray", note: "Off" },
};

const TUNNEL: Record<TunnelStatus["state"], { tone: Tone; note?: string }> = {
  online: { tone: "green" },
  installing: { tone: "blue", note: "Getting cloudflared" },
  starting: { tone: "blue", note: "Connecting to Cloudflare" },
  failed: { tone: "red", note: "Couldn't connect" },
  off: { tone: "gray" },
};

function PublicAddresses({
  connectionId,
  projectId,
  service,
  running,
}: Props & { running: boolean }) {
  const key = `${connectionId}:${service.id}` as const;
  const tunnel = useRemote(tunnelAtom(key));
  const domains = useRemote(domainsAtom(key));
  const down = running ? undefined : "Visitors see an error while the app isn't running";
  const tunnelLink = (
    <Link to="/w/$connectionId/p/$projectId/tunnel" params={{ connectionId, projectId }} />
  );
  return (
    <>
      {domains.map((d) => (
        <Address
          key={d.id}
          url={`https://${d.hostname}`}
          where="Your domain"
          tone={down && d.state === "secure" ? "amber" : DOMAIN[d.state].tone}
          note={DOMAIN[d.state].note ?? down}
          open={d.state === "secure"}
        />
      ))}
      {tunnel.state !== "off" &&
        (tunnel.publicUrl ? (
          <Address
            url={tunnel.publicUrl}
            where={tunnel.kind === "quick" ? "Quick link" : "Cloudflare tunnel"}
            tone={down && tunnel.state === "online" ? "amber" : TUNNEL[tunnel.state].tone}
            note={TUNNEL[tunnel.state].note ?? down}
            open={tunnel.state === "online"}
          />
        ) : (
          <li className="flex min-h-14 items-center gap-3 py-2 text-sm">
            <StatusDot tone={TUNNEL[tunnel.state].tone} />
            <span className="flex-1">{TUNNEL[tunnel.state].note ?? "Cloudflare tunnel is on"}</span>
            <Button variant="ghost" size="sm" render={tunnelLink}>
              See tunnel
            </Button>
          </li>
        ))}
      {tunnel.state === "off" && domains.length === 0 && (
        <li className="flex min-h-14 items-center gap-3 py-2 text-sm text-muted-foreground">
          <StatusDot tone="gray" />
          <span className="flex-1">No public address</span>
          <Button variant="outline" size="sm" render={tunnelLink}>
            <GlobeIcon />
            Put it online
          </Button>
        </li>
      )}
    </>
  );
}

function Address({
  url,
  where,
  tone,
  note,
  open,
}: {
  url: string;
  where: string;
  tone: Tone;
  /** What's wrong or under way; nothing when it simply works. */
  note?: string | undefined;
  open: boolean;
}) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const shown = url.replace(/^https?:\/\//, "");
  const copy = () => {
    const say = (result: "yes" | "failed") => {
      setCopied(result);
      setTimeout(() => setCopied(null), 2000);
    };
    navigator.clipboard.writeText(url).then(
      () => say("yes"),
      () => say("failed"),
    );
  };
  return (
    <li className="flex min-h-16 items-center gap-3 py-2">
      <StatusDot tone={tone} />
      <div className="flex min-w-0 flex-1 flex-col">
        {open ? (
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            title={shown}
            className="truncate rounded-sm font-mono text-base outline-none hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {shown}
          </a>
        ) : (
          <span className="truncate font-mono text-base text-muted-foreground" title={shown}>
            {shown}
          </span>
        )}
        <span
          role="status"
          className={cn(
            "truncate text-xs text-muted-foreground",
            tone === "red" && "text-destructive-foreground",
          )}
        >
          {copied === "yes"
            ? "Address copied"
            : copied === "failed"
              ? "Couldn't copy it. Select the address instead."
              : note
                ? `${where} · ${note}`
                : where}
        </span>
      </div>
      <div className="flex shrink-0 items-center">
        <Tooltip content="Copy address">
          <Button variant="ghost-muted" size="icon-sm" aria-label={`Copy ${shown}`} onClick={copy}>
            {copied === "yes" ? <CheckIcon /> : <CopyIcon />}
          </Button>
        </Tooltip>
        {open && (
          <Tooltip content="Open in the browser">
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={`Open ${shown}`}
              render={<a href={url} target="_blank" rel="noreferrer" />}
            >
              <ExternalLinkIcon />
            </Button>
          </Tooltip>
        )}
      </div>
    </li>
  );
}
