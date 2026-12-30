import type { GitWatch } from "@selfhost/contracts";
import { CheckIcon, CopyIcon, KeyRoundIcon, WebhookIcon } from "lucide-react";
import { Suspense, useState } from "react";
import { Alert, Button, Input, SettingsRow } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { relativeTime } from "../../../lib/relative-time";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { remoteAccessAtom } from "../../settings/sections/remote-access";
import { automationAtom } from "../atoms";

/** The engine's address for webhooks, as typed on this device (it can't be known from inside). */
const ADDRESS_KEY = "selfhost:webhook-address";
const readAddress = () => {
  try {
    return localStorage.getItem(ADDRESS_KEY) ?? "";
  } catch {
    return "";
  }
};

/**
 * A webhook for push-to-deploy (ADR-0034): the address and secret to give the Git host, so a push
 * deploys at once instead of at the next check. The secret is shown once, when it's made.
 */
export function WebhookRows({
  connectionId,
  serviceId,
  webhook,
  editable,
}: {
  connectionId: string;
  serviceId: string;
  webhook: GitWatch["webhook"];
  editable: boolean;
}) {
  const [secret, setSecret] = useState<string | null>(null);
  const set = useAction(async (action: "create" | "rotate" | "remove") => {
    const result = await (
      await daemon(connectionId)
    ).automation.setWebhook({ id: serviceId, action });
    setSecret(result.secret);
    refresh(automationAtom(`${connectionId}:${serviceId}`));
  });

  if (!webhook) {
    return (
      <SettingsRow
        data-setting="webhook"
        title="Webhook"
        description="Deploy as soon as you push, instead of at the next check. Your Git host calls the engine, so the engine must be reachable from the internet."
        control={
          <Button
            variant="outline"
            size="sm"
            disabled={!editable || set.pending}
            onClick={() => void set.run("create")}
          >
            <WebhookIcon />
            {set.pending ? "Making…" : "Make a webhook"}
          </Button>
        }
      >
        {set.error && <Alert tone="error">{set.error}</Alert>}
      </SettingsRow>
    );
  }

  return (
    <SettingsRow
      data-setting="webhook"
      title="Webhook"
      description={
        webhook.lastDeliveryAt
          ? `Last called ${relativeTime(webhook.lastDeliveryAt)}. While it works, the engine only checks hourly as a fallback.`
          : "Not called yet. Add it to your repository's webhooks, for push events."
      }
      control={
        editable && (
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={set.pending}
              onClick={() => void set.run("rotate")}
            >
              <KeyRoundIcon />
              New secret
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={set.pending}
              onClick={() => void set.run("remove")}
            >
              Remove
            </Button>
          </div>
        )
      }
    >
      <Suspense fallback={<Address path={webhook.path} defaultHost="" defaultPort={null} />}>
        <AddressFromEngine connectionId={connectionId} path={webhook.path} />
      </Suspense>
      {secret && (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium">Secret</span>
          <CopyField value={secret} label="Copy secret" />
          <p className="text-xs text-muted-foreground">
            Shown once. Paste it as the webhook&apos;s secret (GitLab: secret token). Lost it? Make
            a new one.
          </p>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Each call is checked against the secret and only makes the engine look for new commits. If
        you use direct remote access without a tunnel, turn off SSL verification for the self-signed
        certificate.
      </p>
      {set.error && <Alert tone="error">{set.error}</Alert>}
    </SettingsRow>
  );
}

/** The remote access port (and host, when it's a real address), for owners who can read it. */
function AddressFromEngine({ connectionId, path }: { connectionId: string; path: string }) {
  const { can } = useMe(connectionId);
  if (!can("MANAGE_WORKSPACE")) return <Address path={path} defaultHost="" defaultPort={null} />;
  return <AddressWithRemote connectionId={connectionId} path={path} />;
}

function AddressWithRemote({ connectionId, path }: { connectionId: string; path: string }) {
  const access = useRemote(remoteAccessAtom(connectionId));
  const tunnel = access.tunnel;
  const anyHost = ["0.0.0.0", "::", ""].includes(access.host);
  if (tunnel?.hooksUrl) {
    const url = `${tunnel.hooksUrl.replace(/\/+$/, "")}${path}`;
    const tunnelOnline = tunnel.state === "online";
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          {!tunnelOnline && (
            <Alert tone="warning">
              Your engine tunnel isn&apos;t online yet ({tunnel.state}). Start it in Settings →
              Engine → Remote access so Git webhooks can reach this computer.
            </Alert>
          )}
          <span className="text-xs font-medium">
            Payload URL{" "}
            <span className="font-normal text-muted-foreground">
              (Cloudflare tunnel · SSL verification stays on)
            </span>
          </span>
          <CopyField value={url} label="Copy URL" />
        </div>
        {!tunnelOnline && access.enabled && (
          <Address path={path} defaultHost={anyHost ? "" : access.host} defaultPort={access.port} />
        )}
      </div>
    );
  }
  return (
    <>
      {!access.enabled && (
        <Alert tone="warning">
          Remote access is off, so your Git host can&apos;t reach the engine. Turn on a Cloudflare
          tunnel or remote access in Settings → Engine → Remote access.
        </Alert>
      )}
      <Address path={path} defaultHost={anyHost ? "" : access.host} defaultPort={access.port} />
    </>
  );
}

function Address({
  path,
  defaultHost,
  defaultPort,
}: {
  path: string;
  defaultHost: string;
  defaultPort: number | null;
}) {
  const [host, setHost] = useState(() => readAddress() || defaultHost);
  const base = host.trim() || "your-engine.example.com";
  const withPort = /:\d+$/.test(base) || !defaultPort ? base : `${base}:${defaultPort}`;
  const url = `https://${withPort}${path}`;
  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-medium">The engine&apos;s address on the internet</span>
        <Input
          size="sm"
          value={host}
          placeholder="your-engine.example.com or a public IP"
          spellCheck={false}
          className="font-mono"
          onChange={(e) => {
            setHost(e.currentTarget.value);
            try {
              localStorage.setItem(ADDRESS_KEY, e.currentTarget.value);
            } catch {
              // private window: kept for this session only
            }
          }}
        />
      </label>
      <span className="text-xs font-medium">Payload URL</span>
      <CopyField value={url} label="Copy URL" />
    </div>
  );
}

function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-1.5">
      <code
        className="min-w-0 flex-1 truncate rounded-md border border-border bg-muted/40 px-2.5 py-1.5 font-mono text-xs"
        title={value}
      >
        {value}
      </code>
      <Button
        variant="outline"
        size="sm"
        aria-label={label}
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}
