import type { Connection } from "@selfhost/client-sdk";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, LaptopIcon, ServerIcon } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Alert, Button, Field, Input } from "../../components/ui";
import { connectBroker, insideClient } from "../../lib/broker/connect";
import { connectionsAtom, localStatusAtom, useConnections } from "../../lib/broker/atoms";
import { refresh } from "../../lib/state/registry";
import { useRemote } from "../../lib/state/remote";
import { useAction } from "../../lib/state/use-action";
import { StatusDot, type Tone } from "../projects/status";

const STATE: Record<Connection["state"], { text: string; tone: Tone }> = {
  connected: { text: "Connected", tone: "green" },
  unreachable: { text: "Not reachable", tone: "amber" },
  unauthorized: { text: "Needs pairing again", tone: "red" },
};

/** First run and workspace picker: set up this computer, or open a paired workspace. */
export function Welcome() {
  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      <div className="app-drag h-(--titlebar-height) shrink-0" />
      <main className="flex min-h-0 flex-1 justify-center overflow-y-auto px-6 pb-16">
        <div className="flex w-full max-w-md flex-col gap-8 pt-[8vh]">
          <header className="flex flex-col items-center gap-3 text-center">
            <div className="flex size-11 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-lg shadow-primary/24 inset-shadow-[0_1px_--theme(--color-white/20%)]">
              <ServerIcon className="size-5" />
            </div>
            <div className="flex flex-col gap-1">
              <h1 className="text-xl font-semibold tracking-tight">SelfHost Helper</h1>
              <p className="text-sm text-muted-foreground">
                Run your apps on your own computer or server.
              </p>
            </div>
          </header>
          {insideClient() ? (
            <>
              <Workspaces />
              <ThisComputer />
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
      <ul className="overflow-hidden rounded-xl border border-border bg-card shadow-xs/5 *:not-first:border-t *:not-first:border-border/60">
        {connections.map((c) => (
          <li key={c.id}>
            <Link
              to="/w/$connectionId"
              params={{ connectionId: c.id }}
              className="flex items-center gap-3 px-3.5 py-3 outline-none transition-colors hover:bg-accent/60 focus-visible:bg-accent"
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

  if (status.connectionId) return null; // already paired: it's in the list above

  if (!status.running) {
    return (
      <Section title="This computer">
        <Alert
          tone="warning"
          title="The engine isn't running"
          action={
            <Button variant="outline" size="sm" onClick={() => refresh(localStatusAtom)}>
              Check again
            </Button>
          }
        >
          It's the part that keeps your apps running, even when this window is closed.
        </Alert>
      </Section>
    );
  }

  if (status.ownerClaimed) {
    return (
      <Section title="This computer">
        <Alert>The engine on this computer already has an owner. Ask them to invite you.</Alert>
      </Section>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void claim.run();
  };

  return (
    <Section title="Set up this computer">
      <form
        onSubmit={submit}
        className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 shadow-xs/5"
      >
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
          />
        </Field>
        {claim.error && <Alert tone="error">{claim.error}</Alert>}
        <Button type="submit" disabled={!displayName.trim() || claim.pending}>
          {claim.pending ? "Setting up…" : "Become the owner"}
        </Button>
      </form>
    </Section>
  );
}
