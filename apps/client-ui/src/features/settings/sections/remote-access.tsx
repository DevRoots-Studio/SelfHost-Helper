import {
  SUBDOMAIN_SPECS,
  appSubdomainFor,
  normalizeBaseDomain,
  resolveSubdomains,
  type RemoteAccess,
  type RemoteTunnelStatus,
  type SubdomainRole,
} from "@selfhost/contracts";
import { Atom } from "effect/reactivity";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  KeyRoundIcon,
  Loader2Icon,
  PowerIcon,
  ShuffleIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  Field,
  Input,
  SettingsRow,
  SettingsSection,
  SwapLabel,
  Switch,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { cn } from "../../../lib/cn";
import { refresh } from "../../../lib/state/registry";
import { remote, useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { auditAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { openSettings } from "../settings-state";
import { SettingsPage } from "../settings-dialog";

export const remoteAccessAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).remoteAccess.get(), {
    label: `remoteAccess:${connectionId}`,
    refreshMs: 5_000,
  }),
);

/**
 * Remote access (ADR-0010, ADR-0060):
 * - Engine Cloudflare Tunnel so the workspace is reachable from anywhere (quick link or named
 *   tunnel with purpose-built subdomains: api, join, hooks, status, apps).
 * - Direct HTTPS listener with a pinned self-signed key for LAN, VPS, or Tailscale.
 */
export function RemoteAccessSettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  if (!can("MANAGE_WORKSPACE")) {
    return (
      <SettingsPage>
        <Alert>Only the workspace owner can change remote access.</Alert>
      </SettingsPage>
    );
  }
  return <Body connectionId={connectionId} />;
}

function Body({ connectionId }: { connectionId: string }) {
  const access = useRemote(remoteAccessAtom(connectionId));
  return (
    <SettingsPage>
      <EngineTunnelSection connectionId={connectionId} access={access} />
      <DirectAccessSection connectionId={connectionId} access={access} />
    </SettingsPage>
  );
}

const TUNNEL_STATE: Record<
  RemoteTunnelStatus["state"],
  { label: string; variant: "outline" | "warning" | "success" | "destructive" }
> = {
  off: { label: "Offline", variant: "outline" },
  installing: { label: "Getting cloudflared", variant: "warning" },
  starting: { label: "Connecting", variant: "warning" },
  online: { label: "Online", variant: "success" },
  failed: { label: "Problem", variant: "destructive" },
};

function EngineTunnelSection({
  connectionId,
  access,
}: {
  connectionId: string;
  access: RemoteAccess;
}) {
  const tunnel = access.tunnel;
  const [mode, setMode] = useState<"quick" | "token">(tunnel.mode === "token" ? "token" : "quick");
  const [token, setToken] = useState("");
  const [baseDomain, setBaseDomain] = useState(tunnel.subdomains?.baseDomain ?? "");
  const [prefixes, setPrefixes] = useState<Record<SubdomainRole, string>>({
    api: tunnel.subdomains?.prefixes.api ?? "api",
    join: tunnel.subdomains?.prefixes.join ?? "join",
    hooks: tunnel.subdomains?.prefixes.hooks ?? "hooks",
    status: tunnel.subdomains?.prefixes.status ?? "status",
    apps: tunnel.subdomains?.prefixes.apps ?? "apps",
  });
  const [autoStart, setAutoStart] = useState(tunnel.configured ? tunnel.autoStart : true);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const reload = () => refresh(remoteAccessAtom(connectionId), auditAtom(connectionId));

  const start = useAction(async () => {
    await (
      await daemon(connectionId)
    ).remoteAccess.startTunnel({
      mode,
      autoStart,
      ...(mode === "token" && token.trim() ? { token: token.trim() } : {}),
      ...(mode === "token" && baseDomain.trim() ? { baseDomain: baseDomain.trim() } : {}),
      ...(mode === "token" ? { prefixes } : {}),
    });
    setToken("");
    reload();
  });

  const stop = useAction(async () => {
    await (await daemon(connectionId)).remoteAccess.stopTunnel();
    reload();
  });

  const remove = useAction(async () => {
    await (await daemon(connectionId)).remoteAccess.removeTunnel();
    setConfirmRemove(false);
    setBaseDomain("");
    reload();
  });

  const saveSubdomains = useAction(async () => {
    const clean = baseDomain.trim();
    await (
      await daemon(connectionId)
    ).remoteAccess.updateSubdomains({
      baseDomain: clean ? clean : null,
      prefixes,
    });
    reload();
  });

  const running = tunnel.state !== "off";
  const busy = tunnel.state === "installing" || tunnel.state === "starting";
  const reuseToken = tunnel.mode === "token" && tunnel.configured;
  const normalizedDomain = normalizeBaseDomain(baseDomain);

  let previewSubdomains: ReturnType<typeof resolveSubdomains> | null = null;
  let prefixError: string | null = null;
  if (normalizedDomain) {
    try {
      previewSubdomains = resolveSubdomains(normalizedDomain, prefixes);
    } catch (error) {
      prefixError = error instanceof Error ? error.message : "Invalid subdomain prefixes";
    }
  }

  const activeSubdomains = tunnel.subdomains ?? previewSubdomains;
  const canStart =
    mode === "quick"
      ? true
      : Boolean(normalizedDomain && !prefixError && (token.trim().length >= 20 || reuseToken));
  const badge = TUNNEL_STATE[tunnel.state];

  const onStartSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canStart) void start.run();
  };

  return (
    <>
      <SettingsSection
        data-setting="remote-tunnel"
        title="Internet tunnel (Cloudflare)"
        description="Reach this workspace and invite people from any network without opening ports on your router."
      >
        <SettingsRow
          title="Tunnel status"
          description={
            tunnel.error ? (
              tunnel.error
            ) : tunnel.state === "online" && tunnel.apiUrl ? (
              <>
                Reachable anywhere via{" "}
                <code className="font-mono text-foreground">{tunnel.apiUrl}</code>
              </>
            ) : busy ? (
              "Connecting to Cloudflare…"
            ) : (
              "Start a tunnel so teammates on other networks can join and Git webhooks work over verified HTTPS."
            )
          }
          control={
            <div className="flex items-center gap-2">
              <Badge variant={badge.variant}>{badge.label}</Badge>
              {running && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={stop.pending}
                  onClick={() => void stop.run()}
                >
                  {busy ? <Loader2Icon className="animate-spin" /> : <PowerIcon />}
                  <SwapLabel
                    show={stop.pending ? "Stopping…" : "Stop tunnel"}
                    all={["Stop tunnel", "Stopping…"]}
                  />
                </Button>
              )}
              {tunnel.configured && (
                <Button
                  variant="destructive-outline"
                  size="sm"
                  onClick={() => setConfirmRemove(true)}
                >
                  <Trash2Icon />
                  Forget
                </Button>
              )}
            </div>
          }
        />

        {!running && (
          <form onSubmit={onStartSubmit} className="flex flex-col gap-4 px-4 py-4">
            <div
              role="radiogroup"
              aria-label="Tunnel mode"
              className="flex flex-col gap-3 sm:flex-row"
            >
              <ModeCard
                selected={mode === "quick"}
                onSelect={() => setMode("quick")}
                icon={<ShuffleIcon />}
                title="Quick tunnel"
              >
                No Cloudflare account needed. Gives you an instant trycloudflare.com URL that
                changes on restart.
              </ModeCard>
              <ModeCard
                selected={mode === "token"}
                onSelect={() => setMode("token")}
                icon={<GlobeIcon />}
                title="Your domain (subdomains)"
              >
                Use a Cloudflare named tunnel and your domain to get stable purpose-built subdomains
                for API, invites, webhooks, status, and apps.
              </ModeCard>
            </div>

            {mode === "token" && (
              <div className="flex flex-col gap-4">
                <Field
                  label="Base domain"
                  description="SelfHost Helper creates five dedicated subdomains under this domain (e.g. api., join., hooks., status., *.apps.)."
                >
                  <Input
                    aria-label="Base domain"
                    value={baseDomain}
                    onChange={(e) => setBaseDomain(e.target.value)}
                    placeholder="shh.example.com"
                    className="font-mono"
                    spellCheck={false}
                  />
                </Field>
                <Field
                  label="Cloudflare tunnel token"
                  description={
                    reuseToken
                      ? "Leave empty to keep the saved encrypted token."
                      : "From Cloudflare Zero Trust → Networks → Tunnels. Stored encrypted on the engine."
                  }
                >
                  <Input
                    type="password"
                    autoComplete="off"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder={reuseToken ? "••••••••  (saved)" : "eyJhIjoi…"}
                    start={<KeyRoundIcon />}
                    className="font-mono"
                  />
                </Field>
                <details className="rounded-lg border border-border px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium text-muted-foreground select-none">
                    Customize subdomain prefixes (optional)
                  </summary>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {SUBDOMAIN_SPECS.map((spec) => (
                      <label key={spec.role} className="flex flex-col gap-1 text-xs font-medium">
                        {spec.role}
                        <Input
                          size="sm"
                          value={prefixes[spec.role]}
                          onChange={(e) =>
                            setPrefixes((prev) => ({
                              ...prev,
                              [spec.role]: e.target.value.toLowerCase(),
                            }))
                          }
                          className="font-mono"
                          spellCheck={false}
                        />
                      </label>
                    ))}
                  </div>
                </details>
                {prefixError && <Alert tone="warning">{prefixError}</Alert>}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3.5">
              <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                <Switch checked={autoStart} onCheckedChange={setAutoStart} />
                Start with the engine
              </label>
              <Button type="submit" disabled={!canStart || start.pending}>
                {start.pending ? <Loader2Icon className="animate-spin" /> : <GlobeIcon />}
                <SwapLabel
                  show={start.pending ? "Starting…" : "Start tunnel"}
                  all={["Start tunnel", "Starting…"]}
                />
              </Button>
            </div>
          </form>
        )}

        {(start.error ?? stop.error ?? remove.error ?? saveSubdomains.error) && (
          <div className="px-4 pb-3.5">
            <Alert tone="error">
              {start.error ?? stop.error ?? remove.error ?? saveSubdomains.error}
            </Alert>
          </div>
        )}

        {tunnel.state === "online" && (
          <div className="px-4 pb-3.5">
            <Alert
              tone="success"
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openSettings("members", "invite")}
                >
                  Invite someone
                </Button>
              }
            >
              Tunnel is online. Invites created in Members now include a clickable HTTPS link that
              works from any network.
            </Alert>
          </div>
        )}

        {tunnel.logs.length > 0 && (
          <details className="border-t border-border px-4 py-2.5">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-medium text-muted-foreground select-none">
              <TerminalIcon className="size-3.5" />
              cloudflared output
            </summary>
            <pre className="mt-2 max-h-56 overflow-auto rounded-md bg-neutral-950 p-3 font-mono text-xs leading-5 text-neutral-300">
              {tunnel.logs.join("\n")}
            </pre>
          </details>
        )}
      </SettingsSection>

      {activeSubdomains && (
        <SettingsSection
          data-setting="remote-subdomains"
          title="Purpose-built subdomains"
          description="Each subdomain has one job and enforces its own route boundary on the engine."
        >
          {SUBDOMAIN_SPECS.map((spec) => {
            const host =
              spec.role === "apps" ? activeSubdomains.appsPattern : activeSubdomains[spec.role];
            const url = spec.role === "apps" ? host : `https://${host}`;
            return (
              <SettingsRow
                key={spec.role}
                title={
                  <span className="flex flex-wrap items-center gap-2">
                    <span>{spec.title}</span>
                    <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{host}</code>
                  </span>
                }
                description={spec.reason}
                control={
                  <div className="flex items-center gap-1.5">
                    {spec.role === "status" && tunnel.state === "online" && (
                      <Button
                        variant="ghost"
                        size="sm"
                        render={<a href={url} target="_blank" rel="noreferrer" />}
                      >
                        <ExternalLinkIcon />
                        Open
                      </Button>
                    )}
                    <CopyButton value={url} />
                  </div>
                }
              />
            );
          })}
          <details className="border-t border-border px-4 py-3">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground select-none">
              Cloudflare Tunnel public hostname routing (point all 4 engine subdomains to{" "}
              <code className="font-mono text-foreground">
                {tunnel.originUrl ?? `https://127.0.0.1:${access.port}`}
              </code>{" "}
              with No TLS Verify enabled)
            </summary>
            <div className="mt-3 flex flex-col gap-2">
              <pre className="overflow-auto rounded-md bg-neutral-950 p-3 font-mono text-xs leading-5 text-neutral-300">
                {ingressSnippet(
                  activeSubdomains,
                  tunnel.originUrl ?? `https://127.0.0.1:${access.port}`,
                )}
              </pre>
              {running && (
                <div className="flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!normalizedDomain || !!prefixError || saveSubdomains.pending}
                    onClick={() => void saveSubdomains.run()}
                  >
                    Save subdomain changes
                  </Button>
                </div>
              )}
            </div>
          </details>
        </SettingsSection>
      )}

      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Forget this engine tunnel?"
        description="The tunnel stops immediately and its saved token and subdomain configuration are removed."
        confirmLabel="Forget tunnel"
        pendingLabel="Forgetting…"
        pending={remove.pending}
        error={remove.error}
        onConfirm={() => void remove.run()}
      />
    </>
  );
}

function ingressSnippet(sub: ReturnType<typeof resolveSubdomains>, originUrl: string): string {
  const hostnames = [sub.api, sub.join, sub.hooks, sub.status];
  const lines = ["ingress:"];
  for (const hostname of hostnames) {
    lines.push(
      `  - hostname: ${hostname}`,
      `    service: ${originUrl}`,
      "    originRequest:",
      "      noTLSVerify: true",
    );
  }
  lines.push(
    `  # User apps can use ${appSubdomainFor(sub, "my-app")} pointing at each app's local port`,
    "  - service: http_status:404",
  );
  return lines.join("\n");
}

function DirectAccessSection({
  connectionId,
  access,
}: {
  connectionId: string;
  access: RemoteAccess;
}) {
  const [host, setHost] = useState(access.host);
  const [port, setPort] = useState(String(access.port));
  const save = useAction(async (patch: { enabled: boolean; host?: string; port?: number }) => {
    await (await daemon(connectionId)).remoteAccess.update(patch);
    refresh(remoteAccessAtom(connectionId), auditAtom(connectionId));
  });
  const locked = access.managedByEnvironment;
  const portNumber = Number(port);
  const portValid = Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535;
  const changed = host.trim() !== access.host || portNumber !== access.port;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!portValid || !host.trim()) return;
    void save.run({ enabled: access.enabled, host: host.trim(), port: portNumber });
  };

  return (
    <>
      {locked && (
        <Alert>
          Set by <code className="font-mono">SELFHOST_REMOTE_LISTEN</code> where the engine runs, so
          it can&apos;t be changed here.
        </Alert>
      )}
      <SettingsSection
        data-setting="remote-access"
        title="Direct access (LAN / Tailscale / VPS)"
        description="Optional direct HTTPS listener using this engine's pinned self-signed key. Leave off if you only connect through the Cloudflare tunnel above."
      >
        <SettingsRow
          title="Direct remote listener"
          description="People on the same network, Tailscale, or a server with a public IP can connect directly."
          control={
            <Switch
              aria-label="Remote access"
              checked={access.enabled}
              disabled={locked || save.pending}
              onCheckedChange={(enabled) => void save.run({ enabled })}
            />
          }
        />
        <SettingsRow
          title="Status"
          description={<StatusText access={access} />}
          control={<StatusBadge access={access} />}
        />
      </SettingsSection>

      <SettingsSection
        title="Direct listen address"
        description="Where the direct listener binds. 0.0.0.0 means every network this computer is on."
      >
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3 px-4 py-3.5">
          <label className="flex min-w-40 flex-1 flex-col gap-1.5 text-xs font-medium">
            Listen on
            <Input
              aria-label="Listen on"
              value={host}
              onChange={(e) => setHost(e.target.value)}
              disabled={locked}
              className="font-mono"
              spellCheck={false}
            />
          </label>
          <label className="flex w-28 flex-col gap-1.5 text-xs font-medium">
            Port
            <Input
              aria-label="Port"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              disabled={locked}
              inputMode="numeric"
              className="font-mono"
            />
          </label>
          <Button
            type="submit"
            variant="outline"
            disabled={locked || !changed || !portValid || !host.trim() || save.pending}
          >
            <SwapLabel show={save.pending ? "Saving…" : "Save"} all={["Save", "Saving…"]} />
          </Button>
        </form>
        {!portValid && (
          <div className="px-4 pb-3">
            <Alert tone="warning">The port is a number from 1 to 65535.</Alert>
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        title="This engine's key"
        description="Direct connections pin this key on every request so nobody can pose as this computer."
      >
        <SettingsRow
          title="Fingerprint"
          description={<code className="font-mono text-xs break-all">{access.fingerprint}</code>}
          control={<CopyButton value={access.fingerprint} />}
        />
      </SettingsSection>

      {save.error && <Alert tone="error">{save.error}</Alert>}
      {access.enabled && access.listening && access.tunnel.state !== "online" && (
        <Alert
          tone="success"
          action={
            <Button variant="outline" size="sm" onClick={() => openSettings("members", "invite")}>
              Invite someone
            </Button>
          }
        >
          Direct listener is ready for LAN/Tailscale invites. Start the tunnel above to invite
          people from any network.
        </Alert>
      )}
    </>
  );
}

function ModeCard({
  selected,
  onSelect,
  icon,
  title,
  children,
}: {
  selected: boolean;
  onSelect(): void;
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        "flex flex-1 flex-col gap-2 rounded-xl border p-4 text-start outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4.5",
        selected
          ? "border-primary/60 bg-primary/5 ring-1 ring-primary/30"
          : "border-border hover:border-input hover:bg-accent/40",
      )}
    >
      <span
        className={cn(
          "flex items-center gap-2 text-sm font-semibold",
          selected && "[&_svg]:text-primary",
        )}
      >
        {icon}
        {title}
      </span>
      <span className="text-xs text-muted-foreground">{children}</span>
    </button>
  );
}

function StatusText({ access }: { access: RemoteAccess }) {
  if (access.error) return <>{access.error}</>;
  if (!access.enabled) return <>Only this computer (or the tunnel above) can reach the engine.</>;
  if (access.listening) {
    return (
      <>
        Listening on <code className="font-mono">{`${access.host}:${access.port}`}</code>
      </>
    );
  }
  return <>Starting…</>;
}

function StatusBadge({ access }: { access: RemoteAccess }) {
  if (access.error) return <Badge variant="destructive">Problem</Badge>;
  if (!access.enabled) return <Badge variant="outline">Off</Badge>;
  return access.listening ? (
    <Badge variant="success">On</Badge>
  ) : (
    <Badge variant="warning">Starting</Badge>
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        void navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
      <SwapLabel show={copied ? "Copied" : "Copy"} all={["Copy", "Copied"]} />
    </Button>
  );
}
