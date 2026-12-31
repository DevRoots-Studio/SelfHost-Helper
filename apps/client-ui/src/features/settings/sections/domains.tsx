import { Atom } from "effect/reactivity";
import { useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  Input,
  SettingsRow,
  SettingsSection,
  SwapLabel,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { remote, useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-dialog";
import { wholeNumber } from "./logs";

export const domainSettingsAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).domains.settings(), {
    label: `domainSettings:${connectionId}`,
    refreshMs: 10_000,
  }),
);

const CADDY: Record<string, string> = {
  off: "Not running: no app has a domain yet.",
  installing: "Getting Caddy…",
  starting: "Starting…",
  running: "Running.",
  failed: "Not working.",
};

/** Where Caddy listens for apps' domains, and the email for certificates (ADR-0025). */
export function DomainSettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  if (!can("MANAGE_WORKSPACE")) {
    return (
      <SettingsPage>
        <Alert>Only people who can manage the workspace can change these.</Alert>
      </SettingsPage>
    );
  }
  return <Body connectionId={connectionId} />;
}

function Body({ connectionId }: { connectionId: string }) {
  const state = useRemote(domainSettingsAtom(connectionId));
  const [http, setHttp] = useState(String(state.settings.httpPort));
  const [https, setHttps] = useState(String(state.settings.httpsPort));
  const [email, setEmail] = useState(state.settings.email ?? "");
  const save = useAction(
    async (next: { httpPort: number; httpsPort: number; email: string | null }) => {
      await (await daemon(connectionId)).domains.setSettings(next);
      refresh(domainSettingsAtom(connectionId));
    },
  );
  const httpPort = wholeNumber(http, 1, 65535);
  const httpsPort = wholeNumber(https, 1, 65535);
  const valid = httpPort !== null && httpsPort !== null && httpPort !== httpsPort;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) void save.run({ httpPort, httpsPort, email: email.trim() || null });
  };
  return (
    <SettingsPage>
      <SettingsSection
        data-setting="domain-ports"
        title="Domains"
        description="Apps' domains are served by Caddy, which gets and renews their HTTPS certificates. Certificate authorities reach the engine's computer on ports 80 and 443."
      >
        <SettingsRow
          title="Caddy"
          description={`${CADDY[state.caddy.state] ?? state.caddy.state} Version ${state.caddy.version}.`}
        >
          {state.caddy.error && <Alert tone="error">{state.caddy.error}</Alert>}
        </SettingsRow>
        <form onSubmit={submit} className="flex flex-col gap-3 px-4 phone:px-0 py-3.5">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex w-28 flex-col gap-1.5 text-xs font-medium">
              HTTP port
              <Input
                value={http}
                inputMode="numeric"
                className="font-mono"
                onChange={(e) => setHttp(e.target.value)}
              />
            </label>
            <label className="flex w-28 flex-col gap-1.5 text-xs font-medium">
              HTTPS port
              <Input
                value={https}
                inputMode="numeric"
                className="font-mono"
                onChange={(e) => setHttps(e.target.value)}
              />
            </label>
            <label className="flex w-64 flex-col gap-1.5 text-xs font-medium">
              Email for certificate notices (optional)
              <Input
                type="email"
                value={email}
                placeholder="you@example.com"
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <Button type="submit" variant="outline" disabled={!valid || save.pending}>
              <SwapLabel show={save.pending ? "Saving…" : "Save"} all={["Save", "Saving…"]} />
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Can&apos;t use 80 and 443 here (Linux needs privileges for them)? Use ports above 1024,
            like 8080 and 8443, and forward 80 and 443 to them on your router.
          </p>
          <p className="min-h-4 text-xs text-destructive-foreground">
            {!valid ? "Ports are 1 to 65535, and differ." : (save.error ?? "")}
          </p>
        </form>
      </SettingsSection>
    </SettingsPage>
  );
}
