import { Atom } from "effect/reactivity";
import { Badge, Button, SettingsRow, SettingsSection, SwapLabel } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { remote, useRemote } from "../../../lib/state/remote";
import { useUpdates } from "../../../lib/updates";
import { useConnection } from "../../../lib/broker/atoms";
import { openV0Import, pendingApps, v0DataAtom } from "../../v0-import/v0-import-dialog";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-dialog";
import { closeSettings } from "../settings-state";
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

const appVersionAtom = remote(() => window.selfhost!.appVersion!(), { label: "app-version" });

/** This app's version, on phones, where nothing updates it by itself. */
function AppVersionRow() {
  return (
    <SettingsRow
      data-setting="updates"
      title="This app"
      control={<Badge variant="outline">v{useRemote(appVersionAtom)}</Badge>}
    />
  );
}

/** Bring v0's apps over again (ADR-0017), on a computer that had v0. */
function V0ImportRow({ connectionId }: { connectionId: string }) {
  const data = useRemote(v0DataAtom);
  const local = useConnection(connectionId)?.kind === "local";
  const { can } = useMe(connectionId);
  if (!local || !can("PROJECT_CREATE") || data.state === "none") return null;
  if (data.state === "legacy") {
    return (
      <SettingsRow
        title="Apps from v0"
        description="v0’s apps are saved in an older format. Open v0 once to update it, then import them here."
      />
    );
  }
  const waiting = pendingApps(data, connectionId).length;
  return (
    <SettingsRow
      data-setting="v0-import"
      title="Apps from v0"
      description={
        waiting === 0
          ? "Every app SelfHost Helper v0 had on this computer is in this workspace."
          : `${waiting === 1 ? "1 app" : `${waiting} apps`} from SelfHost Helper v0 can be brought into this workspace.`
      }
      control={
        <Button
          variant="outline"
          onClick={() => {
            closeSettings();
            openV0Import();
          }}
        >
          Import from v0
        </Button>
      }
    />
  );
}

export function AboutSettings({ connectionId }: { connectionId: string }) {
  const hello = useRemote(helloAtom(connectionId));
  return (
    <SettingsPage>
      <SettingsSection>
        {window.selfhost?.appVersion ? <AppVersionRow /> : <UpdatesRow />}
        <V0ImportRow connectionId={connectionId} />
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
