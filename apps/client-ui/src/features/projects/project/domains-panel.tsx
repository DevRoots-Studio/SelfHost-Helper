import type { Domain, Service } from "@selfhost/contracts";
import { Atom } from "effect/reactivity";
import { ExternalLinkIcon, GlobeLockIcon, Trash2Icon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Button, Input, Panel, SwapLabel, Tooltip } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { cn } from "../../../lib/cn";
import { refresh } from "../../../lib/state/registry";
import { remote, useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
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
}: {
  connectionId: string;
  service: Service;
}) {
  const { can } = useMe(connectionId);
  if (!can("EXPOSURE_VIEW")) return null;
  return <Body connectionId={connectionId} service={service} manage={can("EXPOSURE_MANAGE")} />;
}

function Body({
  connectionId,
  service,
  manage,
}: {
  connectionId: string;
  service: Service;
  manage: boolean;
}) {
  const key = `${connectionId}:${service.id}` as const;
  const domains = useRemote(domainsAtom(key));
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
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (hostname.trim()) void add.run();
  };

  return (
    <Panel
      title="Domains"
      description="Your own address for this app, like app.example.com, with HTTPS set up and renewed for you."
      className="max-w-3xl"
      bodyClassName="flex flex-col gap-3 pt-3"
    >
      {domains.length > 0 && (
        <ul className="flex flex-col divide-y divide-border/60">
          {domains.map((d) => (
            <li key={d.id} className="flex items-start gap-3 py-2.5">
              <span
                aria-hidden="true"
                className={cn("mt-1.5 size-2 shrink-0 rounded-full", STATE[d.state].dot)}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate font-mono text-sm">{d.hostname}</span>
                <span className="text-xs text-muted-foreground">
                  {STATE[d.state].label}
                  {d.message ? `. ${d.message}` : ""}
                </span>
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
          ))}
        </ul>
      )}
      {manage &&
        (service.port === null ? (
          <Alert>
            This app doesn&apos;t answer on a port, so there&apos;s nothing for a domain to show.
          </Alert>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Input
                aria-label="Domain"
                placeholder="app.example.com"
                value={hostname}
                spellCheck={false}
                autoComplete="off"
                className="font-mono"
                start={<GlobeLockIcon />}
                onChange={(e) => setHostname(e.currentTarget.value)}
              />
              <Button type="submit" disabled={!hostname.trim() || add.pending}>
                <SwapLabel
                  show={add.pending ? "Adding…" : "Add domain"}
                  all={["Add domain", "Adding…"]}
                />
              </Button>
            </div>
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
        .
      </p>
    </Panel>
  );
}
