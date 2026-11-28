import { Atom } from "effect/reactivity";
import { Badge, SettingsRow, SettingsSection } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { remote, useRemote } from "../../../lib/state/remote";
import { SettingsPage } from "../settings-layout";

const helloAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).system.hello(), {
    label: `hello:${connectionId}`,
  }),
);

export function AboutSettings({ connectionId }: { connectionId: string }) {
  const hello = useRemote(helloAtom(connectionId));
  return (
    <SettingsPage title="About" description="Versions and the computer this workspace runs on.">
      <SettingsSection>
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
