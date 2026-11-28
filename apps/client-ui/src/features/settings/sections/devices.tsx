import { LaptopIcon, LogOutIcon } from "lucide-react";
import { useState } from "react";
import { Badge, Button, ConfirmDialog, SettingsRow, SettingsSection } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { auditAtom, devicesAtom } from "../../workspace/atoms";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-layout";

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "never");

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
    <SettingsPage
      title={all ? "Paired devices" : "Your devices"}
      description="Computers that can open this workspace. Signing one out takes effect right away."
    >
      <SettingsSection>
        {devices.map((d) => (
          <SettingsRow
            key={d.id}
            title={
              <span className="flex items-center gap-2">
                <LaptopIcon className="size-4 text-muted-foreground" />
                {d.name}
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
        description="It will need to be paired again to open this workspace."
        confirmLabel={revoke.pending ? "Signing out…" : "Sign out"}
        pending={revoke.pending}
        error={revoke.error}
        onConfirm={() => revoking && void revoke.run(revoking.id)}
      />
    </SettingsPage>
  );
}
