import { CheckIcon, CopyIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, SettingsRow, SettingsSection, SwapLabel } from "../../../components/ui";
import { useAction } from "../../../lib/state/use-action";
import { PHONE_APP_URL } from "../../phone-app/phone-app";
import { PhoneScene } from "../../phone-app/phone-scene";
import { QrCode } from "../../phone-app/qr-code";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-dialog";
import { openSettings } from "../settings-state";

function CopyLink() {
  const [copied, setCopied] = useState(false);
  const copy = useAction(async () => {
    await navigator.clipboard.writeText(PHONE_APP_URL);
    setCopied(true);
  });
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button variant="outline" size="sm" onClick={() => void copy.run()}>
      {copied ? <CheckIcon /> : <CopyIcon />}
      <SwapLabel
        show={copy.error ? "Try again" : copied ? "Copied" : "Copy link"}
        all={["Copy link", "Copied", "Try again"]}
      />
    </Button>
  );
}

export function PhoneAppSettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  return (
    <SettingsPage>
      <div className="overflow-hidden rounded-2xl border border-border bg-muted/50">
        <PhoneScene className="mx-auto max-w-md" />
      </div>
      <SettingsSection data-setting="phone-app">
        <SettingsRow
          title="1. Get the app"
          description="Scan the code with the phone's camera, then open the file it downloads. Android asks once whether your browser may install apps."
          control={
            <div className="flex w-36 flex-col gap-2">
              <QrCode
                text={PHONE_APP_URL}
                label="QR code that downloads the Android app"
                className="size-36"
              />
              <CopyLink />
            </div>
          }
        />
        <SettingsRow
          title="2. Use it away from home"
          description="With the internet tunnel on, the phone reaches this workspace from any network. At home, on the same network, you can skip this."
          control={
            <Button
              variant="outline"
              onClick={() => openSettings("remote-access", "remote-tunnel")}
            >
              Remote access
            </Button>
          }
        />
        <SettingsRow
          title="3. Join this workspace"
          description={
            can("MANAGE_MEMBERS")
              ? "Create an invite, send yourself its link and open it on the phone."
              : "Ask the workspace's owner for an invite link and open it on the phone."
          }
          control={
            can("MANAGE_MEMBERS") && (
              <Button variant="outline" onClick={() => openSettings("members", "invite")}>
                Create an invite
              </Button>
            )
          }
        />
      </SettingsSection>
      <p className="px-1 text-xs text-muted-foreground">
        For Android 8 and newer. There's no iPhone app yet.
      </p>
    </SettingsPage>
  );
}
