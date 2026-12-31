import {
  DEFAULT_SUBDOMAIN_PREFIXES,
  SUBDOMAIN_ROLES,
  SUBDOMAIN_SPECS,
  activeAppHostPattern,
  appSubdomainFor,
  parseAppHostPattern,
  parseWorkspaceDomain,
  resolveSubdomains,
  type RemoteAccess,
  type RemoteTunnelStatus,
  type ResolvedSubdomains,
  type SubdomainOverrides,
  type SubdomainRole,
} from "@selfhost/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  GlobeIcon,
  KeyRoundIcon,
  Loader2Icon,
  PowerIcon,
  RotateCcwIcon,
  ShuffleIcon,
  SlidersHorizontalIcon,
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
import { openSettings, settingsAtom } from "../settings-state";
import { SettingsPage } from "../settings-dialog";

export const remoteAccessAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).remoteAccess.get(), {
    label: `remoteAccess:${connectionId}`,
    refreshMs: 5_000,
  }),
);

/** Non-sensitive workspace domain & tunnel summary readable by any workspace member. */
export const workspaceDomainsAtom = Atom.family((connectionId: string) =>
  remote(
    async () => {
      try {
        return await (await daemon(connectionId)).remoteAccess.subdomains();
      } catch (error) {
        // Older remote engines built before ADR-0060 don't expose `/remote-access/subdomains`.
        const err = error as { code?: unknown; status?: unknown } | null;
        if (err?.code === "NOT_FOUND" || err?.status === 404) {
          return { tunnelMode: "off" as const, tunnelState: "off" as const, subdomains: null };
        }
        throw error;
      }
    },
    {
      label: `workspaceDomains:${connectionId}`,
      refreshMs: 15_000,
    },
  ),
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
  const hasTunnelSupport = access.tunnel !== undefined && access.tunnel !== null;
  return (
    <SettingsPage>
      {hasTunnelSupport ? (
        <EngineTunnelSection connectionId={connectionId} access={access} />
      ) : (
        <Alert>
          Update the remote engine to manage Cloudflare Tunnels and workspace subdomains here.
          Direct access settings below continue to work.
        </Alert>
      )}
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

interface DomainDraft {
  domainInput: string;
  prefixes: Record<SubdomainRole, string>;
  overrides: Record<SubdomainRole, string>;
  appHostPattern: string;
}

function draftFromSubdomains(sub: ResolvedSubdomains | null): DomainDraft {
  const prefixes: Record<SubdomainRole, string> = {
    api: sub?.prefixes.api ?? DEFAULT_SUBDOMAIN_PREFIXES.api,
    join: sub?.prefixes.join ?? DEFAULT_SUBDOMAIN_PREFIXES.join,
    hooks: sub?.prefixes.hooks ?? DEFAULT_SUBDOMAIN_PREFIXES.hooks,
    status: sub?.prefixes.status ?? DEFAULT_SUBDOMAIN_PREFIXES.status,
    apps: sub?.prefixes.apps ?? DEFAULT_SUBDOMAIN_PREFIXES.apps,
  };
  const overrides: Record<SubdomainRole, string> = {
    api: sub?.overrides?.api ?? "",
    join: sub?.overrides?.join ?? "",
    hooks: sub?.overrides?.hooks ?? "",
    status: sub?.overrides?.status ?? "",
    apps: sub?.overrides?.apps ? `*.${sub.overrides.apps}` : "",
  };
  const domainInput = sub
    ? prefixes.apps === "" && !overrides.apps
      ? `*.${sub.baseDomain}`
      : sub.baseDomain
    : "";
  return {
    domainInput,
    prefixes,
    overrides,
    appHostPattern: sub?.appHostPattern ?? "",
  };
}

function buildOverridesPatch(overrides: Record<SubdomainRole, string>): SubdomainOverrides {
  const patch: SubdomainOverrides = {};
  for (const role of SUBDOMAIN_ROLES) {
    const trimmed = overrides[role].trim();
    patch[role] = trimmed ? trimmed : null;
  }
  return patch;
}

function sameDraft(a: DomainDraft, b: DomainDraft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function EngineTunnelSection({
  connectionId,
  access,
}: {
  connectionId: string;
  access: RemoteAccess;
}) {
  const tunnel = access.tunnel;
  const settingsTarget = useAtomValue(settingsAtom).target;
  const savedDraft = draftFromSubdomains(tunnel.subdomains);
  const savedKey = JSON.stringify(savedDraft);
  const [baselineDraft, setBaselineDraft] = useState<DomainDraft>(() => savedDraft);
  const [baselineKey, setBaselineKey] = useState(savedKey);
  const [draft, setDraft] = useState<DomainDraft>(() => savedDraft);
  const [mode, setMode] = useState<"quick" | "token">(tunnel.mode === "token" ? "token" : "quick");
  const [token, setToken] = useState("");
  const [autoStart, setAutoStart] = useState(tunnel.configured ? tunnel.autoStart : true);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showDomainEditor, setShowDomainEditor] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  const editedFromBaseline = !sameDraft(draft, baselineDraft);

  // Sync external updates quietly when the owner hasn't edited locally since the last baseline.
  if (savedKey !== baselineKey) {
    setBaselineKey(savedKey);
    setBaselineDraft(savedDraft);
    if (!editedFromBaseline) {
      setDraft(savedDraft);
    }
  }

  const dirty = !sameDraft(draft, savedDraft);

  const reload = () =>
    refresh(
      remoteAccessAtom(connectionId),
      workspaceDomainsAtom(connectionId),
      auditAtom(connectionId),
    );

  const parsedDomain = parseWorkspaceDomain(draft.domainInput);
  const directRootApps =
    (draft.prefixes.apps === "" || Boolean(parsedDomain?.wildcardApps)) &&
    !draft.overrides.apps.trim();
  const effectivePrefixes: Record<SubdomainRole, string> = {
    ...draft.prefixes,
    apps: directRootApps ? "" : draft.prefixes.apps,
  };

  const trimmedPattern = draft.appHostPattern.trim();
  const parsedPattern = trimmedPattern ? parseAppHostPattern(trimmedPattern) : null;
  const patternError = parsedPattern && !parsedPattern.ok ? parsedPattern.error : null;

  let previewSubdomains: ResolvedSubdomains | null = null;
  let configError: string | null = null;
  if (draft.domainInput.trim()) {
    if (!parsedDomain) {
      configError =
        "Enter a domain or wildcard like workspace1.example.com or *.workspace1.example.com.";
    } else if (!patternError) {
      try {
        const candidateOverrides: SubdomainOverrides = {};
        for (const role of SUBDOMAIN_ROLES) {
          const val = draft.overrides[role].trim();
          if (val) candidateOverrides[role] = val;
        }
        previewSubdomains = resolveSubdomains(parsedDomain.baseDomain, effectivePrefixes, {
          overrides: candidateOverrides,
          appHostPattern: trimmedPattern || null,
        });
      } catch (error) {
        configError = error instanceof Error ? error.message : "Invalid subdomain configuration.";
      }
    }
  }

  const exampleAppHost = previewSubdomains ? appSubdomainFor(previewSubdomains, "my-app") : null;
  const examplePatternWarning =
    exampleAppHost && parsedPattern?.ok && !parsedPattern.compiled.test(exampleAppHost)
      ? `Example app "${exampleAppHost}" doesn't match "${trimmedPattern}".`
      : null;

  const start = useAction(async () => {
    const cleanDomain = draft.domainInput.trim();
    await (
      await daemon(connectionId)
    ).remoteAccess.startTunnel({
      mode,
      autoStart,
      ...(mode === "token" && token.trim() ? { token: token.trim() } : {}),
      ...(mode === "token" && cleanDomain ? { baseDomain: cleanDomain } : {}),
      ...(mode === "token" ? { prefixes: effectivePrefixes } : {}),
      ...(mode === "token" ? { overrides: buildOverridesPatch(draft.overrides) } : {}),
      ...(mode === "token" ? { appHostPattern: trimmedPattern ? trimmedPattern : null } : {}),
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
    setDraft(draftFromSubdomains(null));
    reload();
  });

  const saveSubdomains = useAction(async () => {
    const submitted = draft;
    const cleanDomain = submitted.domainInput.trim();
    const updated = await (
      await daemon(connectionId)
    ).remoteAccess.updateSubdomains({
      baseDomain: cleanDomain ? cleanDomain : null,
      prefixes: effectivePrefixes,
      overrides: buildOverridesPatch(submitted.overrides),
      appHostPattern: trimmedPattern ? trimmedPattern : null,
    });
    const nextDraft = draftFromSubdomains(updated.tunnel.subdomains);
    setBaselineDraft(nextDraft);
    setBaselineKey(JSON.stringify(nextDraft));
    setDraft((current) => (sameDraft(current, submitted) ? nextDraft : current));
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
    reload();
  });

  const running = tunnel.state !== "off";
  const busy = tunnel.state === "installing" || tunnel.state === "starting";
  const reuseToken = tunnel.mode === "token" && tunnel.configured;
  const activeSubdomains = previewSubdomains ?? tunnel.subdomains;
  const canStart =
    mode === "quick"
      ? true
      : Boolean(
          previewSubdomains &&
          !configError &&
          !patternError &&
          (token.trim().length >= 20 || reuseToken),
        );
  const canSaveDomains =
    (!draft.domainInput.trim() || Boolean(previewSubdomains)) && !configError && !patternError;
  const badge = TUNNEL_STATE[tunnel.state];

  const domainTargetRequested =
    settingsTarget === "remote-subdomains" || settingsTarget === "remote-app-pattern";
  const showDomainsSection =
    mode === "token" ||
    tunnel.mode === "token" ||
    tunnel.subdomains !== null ||
    showDomainEditor ||
    domainTargetRequested;

  const hasCustomOverrides = SUBDOMAIN_ROLES.some(
    (role) =>
      draft.overrides[role].trim() !== "" ||
      (role !== "apps" && draft.prefixes[role] !== DEFAULT_SUBDOMAIN_PREFIXES[role]),
  );

  const onDomainInputChange = (value: string) => {
    const nextParsed = parseWorkspaceDomain(value);
    setDraft((prev) => ({
      ...prev,
      domainInput: value,
      prefixes: {
        ...prev.prefixes,
        ...(nextParsed?.wildcardApps ? { apps: "" } : {}),
      },
    }));
  };

  const onToggleDirectRootApps = (checked: boolean) => {
    setDraft((prev) => {
      const stripped = prev.domainInput.trim().replace(/^\*\./, "");
      return {
        ...prev,
        domainInput: stripped ? (checked ? `*.${stripped}` : stripped) : prev.domainInput,
        prefixes: {
          ...prev.prefixes,
          apps: checked ? "" : DEFAULT_SUBDOMAIN_PREFIXES.apps,
        },
        overrides: checked ? { ...prev.overrides, apps: "" } : prev.overrides,
      };
    });
  };

  const onStartSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canStart) void start.run();
  };

  const onSaveDomainsSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (canSaveDomains) void saveSubdomains.run();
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
          <form onSubmit={onStartSubmit} className="flex flex-col gap-4 px-4 phone:px-0 py-4">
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
                Use a Cloudflare named tunnel and your workspace domain (or wildcard like{" "}
                <span className="font-mono">*.workspace1.domain.com</span>) for stable engine and
                app hostnames.
              </ModeCard>
            </div>

            {mode === "token" && (
              <div className="flex flex-col gap-4">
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
                {!previewSubdomains && (
                  <p className="text-xs text-muted-foreground">
                    Set your workspace domain below before starting the named tunnel. You can also
                    change domains, overrides, and app patterns live while the tunnel is running.
                  </p>
                )}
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

        {!showDomainsSection && (
          <SettingsRow
            title="Workspace domain & app pattern"
            description="Optional. Define a workspace domain like *.workspace1.example.com so apps suggest matching hostnames."
            control={
              <Button variant="outline" size="sm" onClick={() => setShowDomainEditor(true)}>
                <GlobeIcon />
                Configure domains
              </Button>
            }
          />
        )}

        {(start.error ?? stop.error ?? remove.error) && (
          <div className="px-4 phone:px-0 pb-3.5">
            <Alert tone="error">{start.error ?? stop.error ?? remove.error}</Alert>
          </div>
        )}

        {tunnel.state === "online" && (
          <div className="px-4 phone:px-0 pb-3.5">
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
          <details className="border-t border-border px-4 phone:px-0 py-2.5">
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

      {showDomainsSection && (
        <SettingsSection
          data-setting="remote-subdomains"
          title="Workspace domains & subdomains"
          description={
            running
              ? "Editable live while the tunnel is running. Changes apply to host routing, invites, webhooks, and app domain suggestions immediately."
              : "Set this workspace's domain or wildcard pattern. Each engine surface stays isolated on its own subdomain."
          }
        >
          <form onSubmit={onSaveDomainsSubmit} className="flex flex-col gap-4 px-4 phone:px-0 py-4">
            <Field
              label="Workspace domain or wildcard"
              description="Use workspace1.example.com (apps under *.apps.workspace1.example.com) or *.workspace1.example.com (apps directly under *.workspace1.example.com)."
            >
              <Input
                aria-label="Base domain"
                value={draft.domainInput}
                onChange={(e) => onDomainInputChange(e.target.value)}
                placeholder="*.workspace1.example.com or shh.example.com"
                className="font-mono"
                spellCheck={false}
              />
            </Field>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-muted/25 px-3 py-2.5">
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-medium">
                  Place apps directly under{" "}
                  <code className="font-mono">
                    *.{parsedDomain?.baseDomain ?? "workspace1.example.com"}
                  </code>
                </span>
                <span className="text-xs text-muted-foreground">
                  Off uses{" "}
                  <code className="font-mono">
                    *.{draft.prefixes.apps || "apps"}.
                    {parsedDomain?.baseDomain ?? "workspace1.example.com"}
                  </code>{" "}
                  instead. Reserved engine subdomains stay protected either way.
                </span>
              </div>
              <Switch
                aria-label="Place apps directly under base domain"
                checked={directRootApps}
                onCheckedChange={onToggleDirectRootApps}
              />
            </div>

            <div data-setting="remote-app-pattern" className="flex flex-col gap-1.5">
              <Field
                label={
                  <span className="flex items-center gap-2">
                    <span>Allowed app hostname pattern (optional)</span>
                    {parsedPattern?.ok && (
                      <Badge variant="outline">
                        {parsedPattern.compiled.kind === "regex" ? "Regex" : "Wildcard"}
                      </Badge>
                    )}
                  </span>
                }
                description="Warn in app Tunnel & Domains when an app hostname doesn't match. Supports wildcards (*.workspace1.example.com, **.example.com) or /regex/."
              >
                <Input
                  aria-label="Allowed app hostname pattern"
                  value={draft.appHostPattern}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, appHostPattern: e.target.value }))
                  }
                  placeholder={
                    previewSubdomains
                      ? `${previewSubdomains.appsPattern} or /^[a-z0-9-]+\\.${previewSubdomains.baseDomain.replace(/\./g, "\\.")}$/`
                      : "*.workspace1.example.com or /^[a-z0-9-]+\\.workspace1\\.example\\.com$/"
                  }
                  className="font-mono"
                  spellCheck={false}
                />
              </Field>
              {patternError && <Alert tone="warning">{patternError}</Alert>}
              {!patternError && examplePatternWarning && (
                <Alert tone="warning">{examplePatternWarning}</Alert>
              )}
            </div>

            <details
              open={hasCustomOverrides || undefined}
              className="rounded-lg border border-border px-3 py-2.5"
            >
              <summary className="flex cursor-pointer items-center gap-2 text-xs font-medium text-muted-foreground select-none">
                <SlidersHorizontalIcon className="size-3.5" />
                Customize subdomain prefixes &amp; exact host overrides
              </summary>
              <div className="mt-3 flex flex-col gap-2.5">
                <p className="text-xs text-muted-foreground">
                  Change a prefix label (for example <code className="font-mono">engine</code>) or
                  enter an exact hostname override (for example{" "}
                  <code className="font-mono">invite.example.com</code> or{" "}
                  <code className="font-mono">*.apps.other.com</code>) to decouple any role from the
                  base domain.
                </p>
                {/* On a phone each role takes two lines: its prefix, and the exact name under it. */}
                <div className="grid grid-cols-[4.5rem_minmax(0,8rem)_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 text-xs phone:grid-cols-[3.5rem_minmax(0,1fr)]">
                  <span className="font-medium text-muted-foreground phone:hidden">Role</span>
                  <span className="font-medium text-muted-foreground phone:hidden">Prefix</span>
                  <span className="font-medium text-muted-foreground phone:hidden">
                    Exact override (optional)
                  </span>
                  {SUBDOMAIN_SPECS.map((spec) => (
                    <div key={spec.role} className="contents">
                      <span className="font-mono font-medium">
                        {spec.role}
                        <span className="hidden font-sans font-normal text-muted-foreground phone:block">
                          prefix
                        </span>
                      </span>
                      <Input
                        aria-label={`${spec.role} prefix`}
                        size="sm"
                        value={effectivePrefixes[spec.role]}
                        placeholder={spec.role === "apps" ? "(root *.)" : spec.defaultPrefix}
                        onChange={(e) => {
                          const val = e.target.value.toLowerCase();
                          setDraft((prev) => ({
                            ...prev,
                            domainInput:
                              spec.role === "apps" && val !== ""
                                ? prev.domainInput.replace(/^\*\./, "")
                                : prev.domainInput,
                            prefixes: { ...prev.prefixes, [spec.role]: val },
                          }));
                        }}
                        className="font-mono"
                        spellCheck={false}
                      />
                      <span
                        aria-hidden
                        className="hidden text-muted-foreground phone:col-span-2 phone:block"
                      >
                        Exact override (optional)
                      </span>
                      <Input
                        aria-label={`${spec.role} exact hostname override`}
                        size="sm"
                        value={draft.overrides[spec.role]}
                        placeholder={
                          spec.role === "apps"
                            ? `*.${parsedDomain?.baseDomain ?? "workspace1.example.com"}`
                            : `${effectivePrefixes[spec.role] || spec.defaultPrefix}.${parsedDomain?.baseDomain ?? "example.com"}`
                        }
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            overrides: { ...prev.overrides, [spec.role]: e.target.value },
                          }))
                        }
                        className="font-mono phone:col-span-2 phone:mb-3"
                        spellCheck={false}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </details>

            {configError && <Alert tone="warning">{configError}</Alert>}
            {saveSubdomains.error && <Alert tone="error">{saveSubdomains.error}</Alert>}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
              <span className="text-xs text-muted-foreground" role="status">
                {savedNotice
                  ? "Saved. Subdomain routing updated immediately."
                  : running
                    ? "Saves live without restarting the tunnel."
                    : "Save now or start the tunnel above to apply."}
              </span>
              <div className="flex items-center gap-2">
                {dirty && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setDraft(savedDraft)}
                  >
                    <RotateCcwIcon />
                    Reset changes
                  </Button>
                )}
                <Button
                  type="submit"
                  variant={running ? "default" : "outline"}
                  size="sm"
                  disabled={!dirty || !canSaveDomains || saveSubdomains.pending}
                >
                  <SwapLabel
                    show={saveSubdomains.pending ? "Saving…" : "Save domain settings"}
                    all={["Save domain settings", "Saving…"]}
                  />
                </Button>
              </div>
            </div>
          </form>

          {activeSubdomains && (
            <>
              {SUBDOMAIN_SPECS.map((spec) => {
                const host =
                  spec.role === "apps" ? activeSubdomains.appsPattern : activeSubdomains[spec.role];
                const url = spec.role === "apps" ? host : `https://${host}`;
                const hasOverride = Boolean(activeSubdomains.overrides?.[spec.role]);
                return (
                  <SettingsRow
                    key={spec.role}
                    title={
                      <span className="flex flex-wrap items-center gap-2">
                        <span>{spec.title}</span>
                        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                          {host}
                        </code>
                        {hasOverride && <Badge variant="outline">Override</Badge>}
                      </span>
                    }
                    description={
                      spec.role === "apps" && activeSubdomains.appHostPattern
                        ? `${spec.reason} Active pattern: ${activeSubdomains.appHostPattern}`
                        : spec.reason
                    }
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
              <details className="border-t border-border px-4 phone:px-0 py-3">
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
                  <div className="flex justify-end">
                    <CopyButton
                      value={ingressSnippet(
                        activeSubdomains,
                        tunnel.originUrl ?? `https://127.0.0.1:${access.port}`,
                      )}
                      label="Copy YAML"
                    />
                  </div>
                </div>
              </details>
            </>
          )}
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

function ingressSnippet(sub: ResolvedSubdomains, originUrl: string): string {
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
    `  # Apps in this workspace match ${activeAppHostPattern(sub)} (e.g. ${appSubdomainFor(sub, "my-app")})`,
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
        description="Where the direct listener binds. 0.0.0.0 means every network the engine's computer is on."
      >
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3 px-4 phone:px-0 py-3.5">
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
          <div className="px-4 phone:px-0 pb-3">
            <Alert tone="warning">The port is a number from 1 to 65535.</Alert>
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        title="This engine's key"
        description="Direct connections pin this key on every request so nobody can pose as the engine."
      >
        <SettingsRow
          title="Fingerprint"
          description={<code className="font-mono text-xs break-all">{access.fingerprint}</code>}
          control={<CopyButton value={access.fingerprint} />}
        />
      </SettingsSection>

      {save.error && <Alert tone="error">{save.error}</Alert>}
      {access.enabled && access.listening && access.tunnel?.state !== "online" && (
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

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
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
      <SwapLabel show={copied ? "Copied" : label} all={[label, "Copied"]} />
    </Button>
  );
}
