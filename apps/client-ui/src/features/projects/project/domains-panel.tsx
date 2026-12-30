import {
  activeAppHostPattern,
  appSubdomainFor,
  checkAppHostname,
  type Domain,
  type Service,
} from "@selfhost/contracts";
import { Atom } from "effect/reactivity";
import { ExternalLinkIcon, GlobeLockIcon, SparklesIcon, Trash2Icon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Badge, Button, Input, Panel, SwapLabel, Tooltip } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { cn } from "../../../lib/cn";
import { refresh } from "../../../lib/state/registry";
import { remote, useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { workspaceDomainsAtom } from "../../settings/sections/remote-access";
import { openSettings } from "../../settings/settings-state";
import { useMe } from "../../workspace/use-me";

/** An app's domains, polled quickly while one is waiting for its certificate. */
export const domainsAtom = Atom.family((key: `${string}:${string}`) => {
  const [connectionId, serviceId] = key.split(":") as [string, string];
  return remote(async () => (await daemon(connectionId)).domains.list({ id: serviceId }), {
    label: `domains:${key}`,
    refreshMs: (list) => (list.some((d) => d.state === "waiting") ? 3000 : 30_000),
  });
});

const STATE: Record<Domain["state"], { label: string; dot: string }> = {
  waiting: { label: "Getting a certificate", dot: "bg-primary animate-pulse" },
  secure: { label: "Secure", dot: "bg-success" },
  error: { label: "Not working", dot: "bg-destructive" },
  off: { label: "Off", dot: "bg-muted-foreground/40" },
};

/**
 * The app at its own domains, with automatic HTTPS (ADR-0025): what's set up, its state in plain
 * words, and how to point a domain here.
 */
export function DomainsPanel({
  connectionId,
  service,
  appSlug,
}: {
  connectionId: string;
  service: Service;
  appSlug?: string;
}) {
  const { can } = useMe(connectionId);
  if (!can("EXPOSURE_VIEW")) return null;
  return (
    <Body
      connectionId={connectionId}
      service={service}
      appSlug={appSlug ?? service.name}
      manage={can("EXPOSURE_MANAGE")}
      canManageWorkspace={can("MANAGE_WORKSPACE")}
    />
  );
}

function Body({
  connectionId,
  service,
  appSlug,
  manage,
  canManageWorkspace,
}: {
  connectionId: string;
  service: Service;
  appSlug: string;
  manage: boolean;
  canManageWorkspace: boolean;
}) {
  const key = `${connectionId}:${service.id}` as const;
  const domains = useRemote(domainsAtom(key));
  const workspaceDomains = useRemote(workspaceDomainsAtom(connectionId));
  const subdomains = workspaceDomains.subdomains;
  const pattern = subdomains ? activeAppHostPattern(subdomains) : null;
  const suggestedHost = subdomains ? appSubdomainFor(subdomains, appSlug) : null;
  const suggestedAlreadyAdded = Boolean(
    suggestedHost && domains.some((d) => d.hostname.toLowerCase() === suggestedHost.toLowerCase()),
  );

  const [hostname, setHostname] = useState("");
  const add = useAction(async () => {
    await (await daemon(connectionId)).domains.add({ id: service.id, hostname });
    setHostname("");
    refresh(domainsAtom(key));
  });
  const remove = useAction(async (domainId: string) => {
    await (await daemon(connectionId)).domains.remove({ id: service.id, domainId });
    refresh(domainsAtom(key));
  });

  const hostCheck = hostname.trim() ? checkAppHostname(hostname, subdomains) : null;
  const reservedCollision = Boolean(hostCheck && !hostCheck.ok && hostCheck.reason === "reserved");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (hostname.trim() && !reservedCollision) void add.run();
  };

  return (
    <Panel
      title="Domains"
      description={
        pattern
          ? `Your own address for this app (workspace pattern: ${pattern}), with HTTPS set up and renewed for you.`
          : "Your own address for this app, like app.example.com, with HTTPS set up and renewed for you."
      }
      className="max-w-3xl"
      bodyClassName="flex flex-col gap-3 pt-3"
    >
      {domains.length > 0 && (
        <ul className="flex flex-col divide-y divide-border/60">
          {domains.map((d) => {
            const check = checkAppHostname(d.hostname, subdomains);
            return (
              <li key={d.id} className="flex items-start gap-3 py-2.5">
                <span
                  aria-hidden="true"
                  className={cn("mt-1.5 size-2 shrink-0 rounded-full", STATE[d.state].dot)}
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-mono text-sm">{d.hostname}</span>
                    {!check.ok && (
                      <Badge variant={check.reason === "reserved" ? "destructive" : "warning"}>
                        {check.reason === "reserved"
                          ? `Reserved (${check.role})`
                          : "Outside pattern"}
                      </Badge>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {STATE[d.state].label}
                    {d.message ? `. ${d.message}` : ""}
                  </span>
                  {!check.ok && (
                    <span className="text-xs text-warning-foreground">{check.message}</span>
                  )}
                </div>
                {d.state === "secure" && (
                  <Tooltip content="Open">
                    <Button
                      variant="ghost-muted"
                      size="icon-sm"
                      aria-label={`Open ${d.hostname}`}
                      render={<a href={`https://${d.hostname}`} target="_blank" rel="noreferrer" />}
                    >
                      <ExternalLinkIcon />
                    </Button>
                  </Tooltip>
                )}
                {manage && (
                  <Tooltip content="Remove">
                    <Button
                      variant="ghost-muted"
                      size="icon-sm"
                      aria-label={`Remove ${d.hostname}`}
                      disabled={remove.pending}
                      onClick={() => void remove.run(d.id)}
                    >
                      <Trash2Icon />
                    </Button>
                  </Tooltip>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {manage &&
        (service.port === null ? (
          <Alert>
            This app doesn&apos;t answer on a port, so there&apos;s nothing for a domain to show.
          </Alert>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <Input
                aria-label="Domain"
                placeholder={suggestedHost ?? "app.example.com"}
                value={hostname}
                spellCheck={false}
                autoComplete="off"
                className="font-mono"
                start={<GlobeLockIcon />}
                onChange={(e) => setHostname(e.currentTarget.value)}
              />
              <Button type="submit" disabled={!hostname.trim() || reservedCollision || add.pending}>
                <SwapLabel
                  show={add.pending ? "Adding…" : "Add domain"}
                  all={["Add domain", "Adding…"]}
                />
              </Button>
            </div>
            {suggestedHost &&
              !suggestedAlreadyAdded &&
              hostname.trim().toLowerCase() !== suggestedHost && (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <SparklesIcon className="size-3.5 shrink-0 text-primary" />
                  <span>Suggested:</span>
                  <button
                    type="button"
                    className="font-mono underline underline-offset-2 hover:text-foreground"
                    onClick={() => setHostname(suggestedHost)}
                  >
                    Use {suggestedHost}
                  </button>
                </div>
              )}
            {hostCheck && !hostCheck.ok && (
              <Alert
                tone={hostCheck.reason === "reserved" ? "error" : "warning"}
                action={
                  suggestedHost && !suggestedAlreadyAdded ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => setHostname(suggestedHost)}
                    >
                      Use suggested
                    </Button>
                  ) : undefined
                }
              >
                {hostCheck.message}
              </Alert>
            )}
            <p className="min-h-4 text-xs text-destructive-foreground">
              {add.error ?? remove.error ?? ""}
            </p>
          </form>
        ))}
      <p className="text-xs leading-relaxed text-muted-foreground">
        Point the domain here first: an <span className="font-mono">A</span> record (or{" "}
        <span className="font-mono">AAAA</span>) at this computer&apos;s public address, and ports
        80 and 443 reaching it (on a home network, forward them on your router). Can&apos;t use
        those ports?{" "}
        <button
          type="button"
          className="underline underline-offset-2 hover:text-foreground"
          onClick={() => openSettings("domains")}
        >
          Choose others in Settings
        </button>
        {canManageWorkspace && (
          <>
            {" · "}
            <button
              type="button"
              className="underline underline-offset-2 hover:text-foreground"
              onClick={() =>
                openSettings("remote-access", subdomains ? "remote-subdomains" : "remote-tunnel")
              }
            >
              {subdomains
                ? "Edit workspace domain pattern"
                : "Configure workspace tunnel & domains"}
            </button>
          </>
        )}
        .
      </p>
    </Panel>
  );
}
