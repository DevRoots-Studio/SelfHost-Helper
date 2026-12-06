import { Atom } from "effect/reactivity";
import { Badge, Button, SettingsRow, SettingsSection, SwapLabel } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { remote, useRemote } from "../../../lib/state/remote";
import { useUpdates } from "../../../lib/updates";
import { SettingsPage } from "../settings-dialog";
import { updateStatusText } from "../update-status";

const helloAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).system.hello(), {
    label: `hello:${connectionId}`,
  }),
);

function UpdatesRow() {
  const { state, check, install } = useUpdates();
  const checking = state.kind === "checking";
  let button = null;
  if (state.kind === "ready") button = <Button onClick={install}>Restart to update</Button>;
  else if (state.kind === "available" && state.mode === "manual")
    button = <Button onClick={install}>Download</Button>;
  else if (state.kind === "idle" || state.kind === "error" || checking)
    button = (
      <Button variant="outline" disabled={checking} onClick={() => void check()}>
        <SwapLabel
          show={checking ? "Checking…" : "Check for updates"}
          all={["Check for updates", "Checking…"]}
        />
      </Button>
    );
  return (
    <SettingsRow
      data-setting="updates"
      title="Updates"
      description={updateStatusText(state)}
      control={button}
    />
  );
}

export function AboutSettings({ connectionId }: { connectionId: string }) {
  const hello = useRemote(helloAtom(connectionId));
  return (
    <SettingsPage>
      <SettingsSection>
        <UpdatesRow />
        <SettingsRow
          title="Engine"
          control={<Badge variant="outline">v{hello.daemonVersion}</Badge>}
        />
        <SettingsRow
          title="API"
          control={
            <Badge variant="outline">
              {hello.apiVersion.major}.{hello.apiVersion.minor}
            </Badge>
          }
        />
        <SettingsRow
          title="Runs on"
          control={
            <span className="text-sm text-muted-foreground">
              {hello.platform.os} · {hello.platform.arch}
            </span>
          }
        />
      </SettingsSection>
      <p className="px-1 text-xs text-muted-foreground">
        Design inspired by T3 Code (MIT). See THIRD_PARTY_NOTICES.md.
      </p>
    </SettingsPage>
  );
}
