import type { Connection } from "@selfhost/client-sdk";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, LaptopIcon, ServerIcon } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Logo } from "../../components/brand/logo";
import { Alert, Button, Field, Input } from "../../components/ui";
import { connectBroker, insideClient } from "../../lib/broker/connect";
import { isMobileApp } from "../../lib/device/phone";
import { connectionsAtom, localStatusAtom, useConnections } from "../../lib/broker/atoms";
import { refresh } from "../../lib/state/registry";
import { useRemote } from "../../lib/state/remote";
import { useAction } from "../../lib/state/use-action";
import { StatusDot, type Tone } from "../projects/status";
import { EngineStopped } from "./engine-start";
import { JoinWorkspace } from "./join-workspace";

const STATE: Record<Connection["state"], { text: string; tone: Tone }> = {
  connected: { text: "Connected", tone: "green" },
  unreachable: { text: "Not reachable", tone: "amber" },
  unauthorized: { text: "Signed out: join again with a new link", tone: "red" },
};

/** First run and workspace picker: set up this computer, or open a paired workspace. */
export function Welcome({ inviteLink }: { inviteLink?: string } = {}) {
  // A phone only opens workspaces that run elsewhere: it has no engine to set up (ADR-0061).
  const mobile = isMobileApp();
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background">
      <div className="app-drag h-(--titlebar-height) shrink-0" />
      <main className="flex min-h-0 flex-1 justify-center overflow-y-auto px-6 pb-16 phone:px-4 phone:pb-0">
        <div className="flex w-full max-w-md flex-col gap-8 pt-[8vh] phone:h-fit phone:pt-[4vh] phone:pb-[calc(2rem+var(--safe-bottom))]">
          <header className="flex flex-col items-center gap-3 text-center">
            <Logo className="size-10 text-foreground" />
            <div className="flex flex-col gap-1">
              <h1 className="font-heading text-3xl leading-tight">SelfHost Helper</h1>
              <p className="text-sm text-muted-foreground">
                {mobile
                  ? "Your apps on your own computer, from your phone."
                  : "Run your apps on your own computer or server."}
              </p>
            </div>
          </header>
          {insideClient() ? (
            <>
              <Workspaces />
              {!mobile && <ThisComputer />}
              <Section title="Join a workspace">
                <JoinWorkspace initialLink={inviteLink} />
              </Section>
            </>
          ) : (
            <Alert tone="error">Open SelfHost Helper from the desktop app.</Alert>
          )}
        </div>
      </main>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-xs font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Workspaces() {
  const connections = useConnections();
  if (connections.length === 0) return null;
  return (
    <Section title="Your workspaces">
      <ul className="border-y border-border *:not-first:border-t *:not-first:border-border/60 phone:overflow-hidden phone:rounded-2xl phone:border-x phone:bg-card">
        {connections.map((c) => (
          <li key={c.id}>
            <Link
              to="/w/$connectionId"
              params={{ connectionId: c.id }}
              className="flex items-center gap-3 px-3.5 py-3 outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent active:bg-accent"
            >
              <span className="flex size-8 items-center justify-center rounded-lg border border-border bg-background text-muted-foreground">
                {c.kind === "local" ? (
                  <LaptopIcon className="size-4" />
                ) : (
                  <ServerIcon className="size-4" />
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{c.label}</span>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <StatusDot tone={STATE[c.state].tone} className="size-1.5" />
                  {STATE[c.state].text}
                </span>
              </span>
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The engine on this computer: not running, already owned, or ready to be claimed. */
function ThisComputer() {
  const status = useRemote(localStatusAtom);
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState("");
  const claim = useAction(async () => {
    const connection = await (
      await connectBroker()
    ).local.claim({ displayName: displayName.trim() });
    refresh(connectionsAtom, localStatusAtom);
    await navigate({ to: "/w/$connectionId", params: { connectionId: connection.id } });
  });
  const signIn = useAction(async () => {
    const connection = await (await connectBroker()).local.signIn({});
    refresh(connectionsAtom, localStatusAtom);
    await navigate({ to: "/w/$connectionId", params: { connectionId: connection.id } });
  });

  if (status.connectionId) return null; // already paired: it's in the list above

  // Booting (the first start takes seconds): the setup form shows already, waiting, so the
  // sections below don't drop when the engine answers. Stopped or failed: say so.
  const booting = !status.running && status.starting;
  if (!status.running && !booting) {
    return (
      <Section title="This computer">
        <EngineStopped status={status} />
      </Section>
    );
  }

  if (!booting && status.ownerClaimed) {
    // Only this computer account can reach the engine's local pipe: that's its owner, back
    // after losing this app's saved sign-in (ADR-0039).
    return (
      <Section title="This computer">
        <div className="flex flex-col items-start gap-3 border-t border-border pt-5">
          <p className="text-sm text-muted-foreground">
            The engine here is already set up under your account. This app lost its saved sign-in,
            so sign in again to get back to your apps.
          </p>
          {signIn.error !== null && <Alert tone="error">{signIn.error}</Alert>}
          <Button disabled={signIn.pending} onClick={() => void signIn.run()}>
            {signIn.pending ? "Signing in…" : "Sign in to this computer"}
          </Button>
        </div>
      </Section>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void claim.run();
  };

  return (
    <Section title="Set up this computer">
      <form onSubmit={submit} className="flex flex-col gap-4 border-t border-border pt-5">
        <p className="text-sm text-muted-foreground">
          You'll be the owner: you can run apps here and later invite others to help.
        </p>
        <Field label="Your name" description="Shown to people you invite.">
          <Input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="e.g. Sam"
            maxLength={100}
            required
            autoFocus
            disabled={booting}
          />
        </Field>
        {claim.error && <Alert tone="error">{claim.error}</Alert>}
        <Button type="submit" disabled={booting || !displayName.trim() || claim.pending}>
          {booting ? "Starting the engine…" : claim.pending ? "Setting up…" : "Become the owner"}
        </Button>
      </form>
    </Section>
  );
}
