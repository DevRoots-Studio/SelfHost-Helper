import {
  activeAppHostPattern,
  appSubdomainFor,
  checkAppHostname,
  type ResolvedSubdomains,
  type Service,
  type TunnelStatus,
} from "@selfhost/contracts";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  KeyRoundIcon,
  Loader2Icon,
  PowerIcon,
  RotateCwIcon,
  Settings2Icon,
  ShuffleIcon,
  SparklesIcon,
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
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { openSettings } from "../../settings/settings-state";
import { workspaceDomainsAtom } from "../../settings/sections/remote-access";
import { useMe } from "../../workspace/use-me";
import { projectAtom, projectsAtom, tunnelAtom } from "../atoms";
import { TabPage } from "./project-layout";
import { DomainsPanel } from "./domains-panel";

type Mode = "quick" | "token";

/** Put the app on the internet through Cloudflare (16-v0-feature-parity "Cloudflare tunnels"). */
export function TunnelTab({
  connectionId,
  projectId,
}: {
  connectionId: string;
  projectId: string;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  if (!project || !service) return null;
  const appSlug = project.slug || project.name;
  return (
    <TabPage>
      <div className="flex flex-col gap-10">
        <Tunnel connectionId={connectionId} service={service} appSlug={appSlug} />
        <DomainsPanel connectionId={connectionId} service={service} appSlug={appSlug} />
      </div>
    </TabPage>
  );
}

function Tunnel({
  connectionId,
  service,
  appSlug,
}: {
  connectionId: string;
  service: Service;
  appSlug: string;
}) {
  const tunnel = useRemote(tunnelAtom(`${connectionId}:${service.id}`));
  const workspaceDomains = useRemote(workspaceDomainsAtom(connectionId));
  const { can } = useMe(connectionId);
  const manage = can("EXPOSURE_MANAGE");
  const manageWorkspace = can("MANAGE_WORKSPACE");
  const on = tunnel.state !== "off";
  const subdomains = workspaceDomains.subdomains;
  const suggestedHost = subdomains ? appSubdomainFor(subdomains, appSlug) : null;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <WorkspaceDomainsBanner
        subdomains={subdomains}
        tunnelState={workspaceDomains.tunnelState}
        suggestedHost={suggestedHost}
        canManageWorkspace={manageWorkspace}
      />
      <StatusCard
        connectionId={connectionId}
        service={service}
        tunnel={tunnel}
        subdomains={subdomains}
        manage={manage}
      />
      {!on && manage && (
        <StartForm
          connectionId={connectionId}
          service={service}
          tunnel={tunnel}
          subdomains={subdomains}
          suggestedHost={suggestedHost}
          canManageWorkspace={manageWorkspace}
        />
      )}
      {tunnel.configured && manage && (
        <TunnelSettings connectionId={connectionId} service={service} tunnel={tunnel} />
      )}
      {tunnel.logs.length > 0 && (
        <details className="group border-t border-border">
          <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-sm font-medium select-none">
            <TerminalIcon className="size-4 text-muted-foreground" />
            cloudflared output
          </summary>
          <pre className="max-h-72 overflow-auto rounded-md bg-neutral-950 p-3 font-mono text-xs leading-5 text-neutral-300">
            {tunnel.logs.join("\n")}
          </pre>
        </details>
      )}
      {!manage && !on && <Alert>Ask someone who can put apps online to start a tunnel.</Alert>}
    </div>
  );
}

function WorkspaceDomainsBanner({
  subdomains,
  tunnelState,
  suggestedHost,
  canManageWorkspace,
}: {
  subdomains: ResolvedSubdomains | null;
  tunnelState: "off" | "installing" | "starting" | "online" | "failed";
  suggestedHost: string | null;
  canManageWorkspace: boolean;
}) {
  if (!subdomains) {
    if (!canManageWorkspace) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/25 px-4 py-3 text-xs">
        <span className="text-muted-foreground">
          Set a workspace domain pattern (for example{" "}
          <code className="font-mono text-foreground">*.workspace1.example.com</code>) to suggest
          matching hostnames and guard reserved engine subdomains across apps.
        </span>
        <Button
          variant="outline"
          size="xs"
          onClick={() => openSettings("remote-access", "remote-tunnel")}
        >
          <Settings2Icon />
          Configure workspace domains
        </Button>
      </div>
    );
  }

  const pattern = activeAppHostPattern(subdomains);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/25 px-4 py-3 text-xs">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-foreground">Workspace app domain pattern</span>
          <code className="rounded bg-background px-1.5 py-0.5 font-mono text-foreground">
            {pattern}
          </code>
          <Badge variant={tunnelState === "online" ? "success" : "outline"}>
            {tunnelState === "online" ? "Engine tunnel online" : "Engine tunnel offline"}
          </Badge>
        </div>
        {suggestedHost && (
          <span className="text-muted-foreground">
            Suggested for this app:{" "}
            <code className="font-mono text-foreground">{suggestedHost}</code>
          </span>
        )}
      </div>
      {canManageWorkspace && (
        <Button
          variant="outline"
          size="xs"
          onClick={() => openSettings("remote-access", "remote-subdomains")}
        >
          <Settings2Icon />
          Workspace domains
        </Button>
      )}
    </div>
  );
}

const STATE: Record<TunnelStatus["state"], { label: string; tone: string }> = {
  off: { label: "Offline", tone: "bg-muted-foreground/40" },
  installing: { label: "Getting cloudflared", tone: "bg-primary animate-pulse" },
  starting: { label: "Connecting to Cloudflare", tone: "bg-primary animate-pulse" },
  online: { label: "Online", tone: "bg-success shadow-[0_0_0_4px] shadow-success/16" },
  failed: { label: "Couldn't connect", tone: "bg-destructive" },
};

function StatusCard({
  connectionId,
  service,
  tunnel,
  subdomains,
  manage,
}: {
  connectionId: string;
  service: Service;
  tunnel: TunnelStatus;
  subdomains: ResolvedSubdomains | null;
  manage: boolean;
}) {
  const { can } = useMe(connectionId);
  const [copied, setCopied] = useState(false);
  // A4: feedback is said in a region that's on the page before it.
  const [said, setSaid] = useState("");
  const say = (text: string) => {
    setSaid(text);
    setTimeout(() => setSaid(""), 3000);
  };
  const stop = useAction(async () => {
    await (await daemon(connectionId)).tunnels.stop({ id: service.id });
    refresh(tunnelAtom(`${connectionId}:${service.id}`));
  });
  // ST2: a failed tunnel offers the way out: start it again with the same settings.
  const retry = useAction(async () => {
    await (
      await daemon(connectionId)
    ).tunnels.start({
      id: service.id,
      kind: tunnel.kind ?? "quick",
      autoStart: tunnel.autoStart,
      ...(tunnel.hostname && { hostname: tunnel.hostname }),
    });
    refresh(tunnelAtom(`${connectionId}:${service.id}`));
  });
  const startApp = useAction(async () => {
    await (await daemon(connectionId)).services.deploy({ id: service.id });
    refresh(projectsAtom(connectionId));
  });
  const state = STATE[tunnel.state];
  const busy = tunnel.state === "installing" || tunnel.state === "starting";
  const hostCheck =
    tunnel.kind === "token" && tunnel.hostname
      ? checkAppHostname(tunnel.hostname, subdomains)
      : null;

  return (
    <div className="relative border-b border-border pb-6">
      <div className="relative flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-3">
          <span className="flex items-center gap-2 text-sm font-medium">
            <span className={cn("size-2 rounded-full", state.tone)} />
            {state.label}
            {tunnel.kind && (
              <span className="text-muted-foreground">
                · {tunnel.kind === "quick" ? "Quick link" : "Your domain"}
              </span>
            )}
          </span>
          {tunnel.publicUrl ? (
            <div className="flex min-w-0 items-center gap-2">
              <a
                href={tunnel.publicUrl}
                target="_blank"
                rel="noreferrer"
                className="truncate font-mono text-lg font-medium text-foreground hover:text-primary hover:underline"
              >
                {tunnel.publicUrl.replace(/^https:\/\//, "")}
              </a>
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label="Copy address"
                onClick={() => {
                  navigator.clipboard.writeText(tunnel.publicUrl!).then(
                    () => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                      say("Address copied");
                    },
                    () => say("Couldn't copy the address. Select it and copy it instead."),
                  );
                }}
              >
                {copied ? <CheckIcon /> : <CopyIcon />}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {busy
                ? "This takes a few seconds."
                : tunnel.state === "failed"
                  ? `${tunnel.error ?? "cloudflared stopped."} Try again, or open the cloudflared output below to see why.`
                  : "Give your app a public https address anyone can open, without opening ports on your router."}
            </p>
          )}
          {service.status !== "running" && tunnel.state === "online" && (
            <p className="flex flex-wrap items-center gap-2 text-xs text-warning-foreground">
              The app isn't running, so visitors will see an error.
              {can("SERVICE_DEPLOY") && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={startApp.pending}
                  onClick={() => void startApp.run()}
                >
                  <SwapLabel
                    show={startApp.pending ? "Starting…" : "Start the app"}
                    all={["Start the app", "Starting…"]}
                  />
                </Button>
              )}
            </p>
          )}
          <p role="status" className="sr-only">
            {said}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {tunnel.publicUrl && (
            <Button
              variant="outline"
              render={<a href={tunnel.publicUrl} target="_blank" rel="noreferrer" />}
            >
              <ExternalLinkIcon />
              Open
            </Button>
          )}
          {manage && tunnel.state === "failed" && (
            <Button disabled={retry.pending} onClick={() => void retry.run()}>
              <RotateCwIcon className={retry.pending ? "animate-spin" : undefined} />
              <SwapLabel
                show={retry.pending ? "Trying…" : "Try again"}
                all={["Try again", "Trying…"]}
              />
            </Button>
          )}
          {manage && tunnel.state !== "off" && (
            <Button variant="outline" disabled={stop.pending} onClick={() => void stop.run()}>
              {busy ? <Loader2Icon className="animate-spin" /> : <PowerIcon />}
              <SwapLabel
                show={stop.pending ? "Stopping…" : "Stop tunnel"}
                all={["Stop tunnel", "Stopping…"]}
              />
            </Button>
          )}
        </div>
      </div>
      {hostCheck && !hostCheck.ok && (
        <Alert
          tone={hostCheck.reason === "reserved" ? "error" : "warning"}
          className="relative mt-4"
        >
          {hostCheck.message}
        </Alert>
      )}
      {(stop.error ?? retry.error ?? startApp.error) && (
        <Alert tone="error" className="relative mt-4">
          {stop.error ?? retry.error ?? startApp.error}
        </Alert>
      )}
    </div>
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

function StartForm({
  connectionId,
  service,
  tunnel,
  subdomains,
  suggestedHost,
  canManageWorkspace,
}: {
  connectionId: string;
  service: Service;
  tunnel: TunnelStatus;
  subdomains: ResolvedSubdomains | null;
  suggestedHost: string | null;
  canManageWorkspace: boolean;
}) {
  const [mode, setMode] = useState<Mode>(tunnel.kind ?? (subdomains ? "token" : "quick"));
  const [token, setToken] = useState("");
  const [hostname, setHostname] = useState(tunnel.hostname ?? suggestedHost ?? "");
  const [autoStart, setAutoStart] = useState(tunnel.autoStart);
  const start = useAction(async () => {
    await (
      await daemon(connectionId)
    ).tunnels.start({
      id: service.id,
      kind: mode,
      autoStart,
      ...(mode === "token" && token.trim() && { token: token.trim() }),
      ...(mode === "token" && hostname.trim() && { hostname: hostname.trim() }),
    });
    setToken("");
    refresh(tunnelAtom(`${connectionId}:${service.id}`));
  });
  const reuseToken = tunnel.kind === "token" && tunnel.configured;
  const hostCheck =
    mode === "token" && hostname.trim() ? checkAppHostname(hostname, subdomains) : null;
  const reservedCollision = Boolean(hostCheck && !hostCheck.ok && hostCheck.reason === "reserved");
  const canStart =
    mode === "quick"
      ? service.port !== null
      : (token.trim().length >= 20 || reuseToken) && !reservedCollision;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canStart) void start.run();
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <div
        role="radiogroup"
        aria-label="Kind of address"
        className="flex flex-col gap-3 sm:flex-row"
      >
        <ModeCard
          selected={mode === "quick"}
          onSelect={() => setMode("quick")}
          icon={<ShuffleIcon />}
          title="Quick link"
        >
          No account needed. You get a random trycloudflare.com address that changes each time it
          starts.
        </ModeCard>
        <ModeCard
          selected={mode === "token"}
          onSelect={() => setMode("token")}
          icon={<GlobeIcon />}
          title="Your domain"
        >
          Use a tunnel from your Cloudflare account for a stable address like{" "}
          <span className="font-mono">{suggestedHost ?? "app.example.com"}</span>.
        </ModeCard>
      </div>

      {mode === "token" && (
        <div className="flex flex-col gap-4">
          <ol className="flex list-decimal flex-col gap-1 ps-5 text-xs text-muted-foreground">
            <li>
              In the Cloudflare dashboard, open Zero Trust → Networks → Tunnels and create a tunnel.
            </li>
            <li>
              Add a public hostname
              {suggestedHost ? (
                <>
                  {" "}
                  (for example{" "}
                  <code className="rounded bg-muted px-1 font-mono text-foreground">
                    {suggestedHost}
                  </code>
                  )
                </>
              ) : null}{" "}
              that points to{" "}
              <code className="rounded bg-muted px-1 font-mono text-foreground">
                http://localhost:{service.port ?? "PORT"}
              </code>
              .
            </li>
            <li>Copy the tunnel token and paste it here.</li>
          </ol>
          <Field
            label="Tunnel token"
            description={
              reuseToken
                ? "Leave empty to keep the saved token."
                : "Stored encrypted on the engine."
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
          <Field
            label="Public hostname"
            description={
              subdomains
                ? `Workspace pattern: ${activeAppHostPattern(subdomains)}. Shown here so you can open it.`
                : "Shown here so you can open it. Optional."
            }
          >
            <div className="flex flex-col gap-2">
              <Input
                value={hostname}
                onChange={(e) => setHostname(e.target.value)}
                placeholder={suggestedHost ?? "app.example.com"}
                className="font-mono"
                spellCheck={false}
              />
              {suggestedHost && hostname.trim().toLowerCase() !== suggestedHost && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <SparklesIcon className="size-3.5 shrink-0 text-primary" />
                  <button
                    type="button"
                    className="font-mono underline underline-offset-2 hover:text-foreground"
                    onClick={() => setHostname(suggestedHost)}
                  >
                    Use {suggestedHost}
                  </button>
                </div>
              )}
            </div>
          </Field>
          {hostCheck && !hostCheck.ok && (
            <Alert
              tone={hostCheck.reason === "reserved" ? "error" : "warning"}
              action={
                <div className="flex items-center gap-1.5">
                  {suggestedHost && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => setHostname(suggestedHost)}
                    >
                      Use suggested
                    </Button>
                  )}
                  {canManageWorkspace && hostCheck.reason === "pattern-mismatch" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => openSettings("remote-access", "remote-app-pattern")}
                    >
                      Edit pattern
                    </Button>
                  )}
                </div>
              }
            >
              {hostCheck.message}
            </Alert>
          )}
        </div>
      )}

      {mode === "quick" && service.port === null && (
        <Alert tone="warning">
          This app doesn't serve a website, so there's nothing to put online.
        </Alert>
      )}
      {start.error && <Alert tone="error">{start.error}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <label className="flex cursor-pointer items-center gap-2.5 text-sm">
          <Switch checked={autoStart} onCheckedChange={setAutoStart} />
          Start with the engine
        </label>
        <Button type="submit" disabled={!canStart || start.pending}>
          {start.pending ? <Loader2Icon className="animate-spin" /> : <GlobeIcon />}
          <SwapLabel
            show={start.pending ? "Starting…" : "Put it online"}
            all={["Put it online", "Starting…"]}
          />
        </Button>
      </div>
    </form>
  );
}

function TunnelSettings({
  connectionId,
  service,
  tunnel,
}: {
  connectionId: string;
  service: Service;
  tunnel: TunnelStatus;
}) {
  const [confirm, setConfirm] = useState(false);
  const atom = tunnelAtom(`${connectionId}:${service.id}`);
  const remove = useAction(async () => {
    await (await daemon(connectionId)).tunnels.remove({ id: service.id });
    refresh(atom);
    setConfirm(false);
  });
  return (
    <SettingsSection title="Saved tunnel">
      <SettingsRow
        title={
          tunnel.kind === "token" ? (tunnel.hostname ?? "Your Cloudflare tunnel") : "Quick link"
        }
        description={
          tunnel.autoStart
            ? "Starts again whenever the engine starts."
            : "Starts only when you press the button."
        }
        control={
          <Button variant="destructive-outline" size="sm" onClick={() => setConfirm(true)}>
            <Trash2Icon />
            Forget
          </Button>
        }
      />
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Forget this tunnel?"
        description="It goes offline and its saved token is deleted from the engine."
        confirmLabel="Forget tunnel"
        pendingLabel="Forgetting…"
        pending={remove.pending}
        error={remove.error}
        onConfirm={() => void remove.run()}
      />
    </SettingsSection>
  );
}
