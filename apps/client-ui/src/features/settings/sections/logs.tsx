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

export const logRetentionAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).logs.retention(), {
    label: `logRetention:${connectionId}`,
  }),
);

/** The whole number a field holds, or null while it isn't one in range. */
export function wholeNumber(text: string, min: number, max: number): number | null {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/**
 * How long apps' logs are kept (ADR-0028). Applies to every app in the workspace; older logs are
 * removed in the background.
 */
export function LogsSettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  if (!can("MANAGE_WORKSPACE")) {
    return (
      <SettingsPage>
        <Alert>Only people who can manage the workspace can change how long logs are kept.</Alert>
      </SettingsPage>
    );
  }
  return <Body connectionId={connectionId} />;
}

function Body({ connectionId }: { connectionId: string }) {
  const current = useRemote(logRetentionAtom(connectionId));
  const [days, setDays] = useState(String(current.maxAgeDays));
  const [size, setSize] = useState(String(current.maxSizeMb));
  const save = useAction(async (next: { maxAgeDays: number; maxSizeMb: number }) => {
    await (await daemon(connectionId)).logs.setRetention(next);
    refresh(logRetentionAtom(connectionId));
  });
  const maxAgeDays = wholeNumber(days, 1, 3650);
  const maxSizeMb = wholeNumber(size, 16, 1_048_576);
  const valid = maxAgeDays !== null && maxSizeMb !== null;
  const changed = maxAgeDays !== current.maxAgeDays || maxSizeMb !== current.maxSizeMb;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) void save.run({ maxAgeDays, maxSizeMb });
  };

  return (
    <SettingsPage>
      <SettingsSection
        data-setting="log-retention"
        title="Keeping logs"
        description="Each app's logs are compressed once a file fills up. Whichever limit is hit first removes the oldest logs, for every app in this workspace."
      >
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3 px-4 phone:px-0 py-3.5">
          <label className="flex w-36 flex-col gap-1.5 text-xs font-medium">
            Keep for (days)
            <Input
              aria-label="Keep logs for days"
              value={days}
              onChange={(e) => setDays(e.target.value)}
              inputMode="numeric"
              className="font-mono"
            />
          </label>
          <label className="flex w-44 flex-col gap-1.5 text-xs font-medium">
            At most, per app (MB)
            <Input
              aria-label="Most log megabytes per app"
              value={size}
              onChange={(e) => setSize(e.target.value)}
              inputMode="numeric"
              className="font-mono"
            />
          </label>
          <Button type="submit" variant="outline" disabled={!valid || !changed || save.pending}>
            <SwapLabel show={save.pending ? "Saving…" : "Save"} all={["Save", "Saving…"]} />
          </Button>
        </form>
        {!valid && (
          <div className="px-4 phone:px-0 pb-3">
            <Alert tone="warning">
              Days: 1 to 3650. Size: 16 to 1048576 MB. The newest log file is always kept.
            </Alert>
          </div>
        )}
      </SettingsSection>
      <SettingsSection data-setting="log-download">
        <SettingsRow
          title="Download logs"
          description="Open an app's Console and use the download button to save its logs as text or NDJSON."
        />
      </SettingsSection>
      {save.error && <Alert tone="error">{save.error}</Alert>}
    </SettingsPage>
  );
}
