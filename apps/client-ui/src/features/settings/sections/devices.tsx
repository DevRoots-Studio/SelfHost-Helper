import { LaptopIcon, LogOutIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";
import { Badge, Button, ConfirmDialog, SettingsRow, SettingsSection } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { auditAtom, devicesAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-dialog";

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "never");

function DeviceIcon({ platform }: { platform: string }) {
  const Icon = /android|ios/i.test(platform) ? SmartphoneIcon : LaptopIcon;
  return <Icon className="size-4 shrink-0 text-muted-foreground" />;
}

export function DevicesSettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  const all = can("MANAGE_MEMBERS");
  const atom = devicesAtom(`${connectionId}:${all ? "all" : "mine"}`);
  const devices = useRemote(atom);
  const [revoking, setRevoking] = useState<{ id: string; name: string } | null>(null);
  const revoke = useAction(async (id: string) => {
    await (await daemon(connectionId)).devices.revoke({ id });
    refresh(atom, auditAtom(connectionId));
    setRevoking(null);
  });

  return (
    <SettingsPage>
      <SettingsSection data-setting="devices">
        {devices.map((d) => (
          <SettingsRow
            key={d.id}
            title={
              <span className="flex min-w-0 flex-wrap items-center gap-2">
                <DeviceIcon platform={d.platform} />
                <span className="min-w-0 wrap-anywhere">{d.name}</span>
                {d.current && <Badge variant="success">This device</Badge>}
              </span>
            }
            description={`${d.platform} · paired ${when(d.createdAt)} · last seen ${when(d.lastSeenAt)}`}
            control={
              !d.current && (
                <Button
                  variant="destructive-outline"
                  size="sm"
                  onClick={() => setRevoking({ id: d.id, name: d.name })}
                >
                  <LogOutIcon />
                  Sign out
                </Button>
              )
            }
          />
        ))}
      </SettingsSection>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title={`Sign out ${revoking?.name ?? ""}?`}
        description="It needs a new invite link to open this workspace again."
        confirmLabel={revoke.pending ? "Signing out…" : "Sign out"}
        pending={revoke.pending}
        error={revoke.error}
        onConfirm={() => revoking && void revoke.run(revoking.id)}
      />
    </SettingsPage>
  );
}
