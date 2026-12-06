import type { RemoteAccess } from "@selfhost/contracts";
import { Atom } from "effect/reactivity";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  SettingsRow,
  SettingsSection,
  SwapLabel,
  Switch,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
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
    refreshMs: 15_000,
  }),
);

/**
 * Remote access (ADR-0010): an HTTPS address so people on other computers can use this workspace.
 * Off by default. Their apps trust only this engine's key, which travels in the invite link.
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
    <SettingsPage>
      {locked && (
        <Alert>
          Set by <code className="font-mono">SELFHOST_REMOTE_LISTEN</code> where the engine runs, so
          it can't be changed here.
        </Alert>
      )}
      <SettingsSection data-setting="remote-access">
        <SettingsRow
          title="Remote access"
          description="People you invite can use this workspace from their own computers, over an encrypted connection."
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
        title="Address"
        description="Where the engine listens. 0.0.0.0 means every network this computer is on."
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
        description="Apps that join check it on every connection, so nobody can pose as this computer. It's in every invite link."
      >
        <SettingsRow
          title="Fingerprint"
          description={
            <code className="font-mono text-[11px] break-all">{access.fingerprint}</code>
          }
          control={<CopyButton value={access.fingerprint} />}
        />
      </SettingsSection>

      {save.error && <Alert tone="error">{save.error}</Alert>}
      {access.enabled && access.listening && (
        <Alert
          tone="success"
          action={
            <Button variant="outline" size="sm" onClick={() => openSettings("members", "invite")}>
              Invite someone
            </Button>
          }
        >
          Ready. Invite people from Members: their invite comes as a link.
        </Alert>
      )}
    </SettingsPage>
  );
}

function StatusText({ access }: { access: RemoteAccess }) {
  if (access.error) return <>{access.error}</>;
  if (!access.enabled) return <>Only this computer can use the workspace.</>;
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
