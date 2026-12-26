import type { Backup } from "@selfhost/contracts";
import { Atom } from "effect/reactivity";
import {
  DownloadIcon,
  ArchiveRestoreIcon,
  HardDriveDownloadIcon,
  Trash2Icon,
  UploadIcon,
} from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  Input,
  Select,
  SettingsRow,
  SettingsSection,
  SwapLabel,
} from "../../../components/ui";
import { connectBroker } from "../../../lib/broker/connect";
import { connectionsAtom, daemon } from "../../../lib/broker/atoms";
import { relativeTime } from "../../../lib/relative-time";
import { refresh } from "../../../lib/state/registry";
import { remote, useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { formatBytes } from "../../projects/project/overview/format";
import { useMe } from "../../workspace/use-me";
import { SettingsPage } from "../settings-dialog";

export const backupsAtom = Atom.family((connectionId: string) =>
  remote(async () => (await daemon(connectionId)).backups.get(), {
    label: `backups:${connectionId}`,
    refreshMs: 30_000,
  }),
);

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const TIMES = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

/** Workspace backups (ADR-0051): a passphrase, when they're made, and the ones kept. */
export function BackupsSettings({ connectionId }: { connectionId: string }) {
  const { can } = useMe(connectionId);
  if (!can("BACKUPS_MANAGE")) {
    return (
      <SettingsPage>
        <Alert>Backups need the “Manage backups” permission.</Alert>
      </SettingsPage>
    );
  }
  return <Body connectionId={connectionId} />;
}

/** Save a base64 file through the browser. */
function saveFile(name: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/gzip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Body({ connectionId }: { connectionId: string }) {
  const state = useRemote(backupsAtom(connectionId));
  const reload = () => refresh(backupsAtom(connectionId));
  const [restoring, setRestoring] = useState<{
    name?: string;
    content?: string;
    label: string;
  } | null>(null);
  const [deleting, setDeleting] = useState<Backup | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const create = useAction(async () => {
    await (await daemon(connectionId)).backups.create();
    reload();
  });
  const settings = useAction(async (next: { dailyAt: string | null; keep: number }) => {
    await (await daemon(connectionId)).backups.setSettings(next);
    reload();
  });
  const download = useAction(async (name: string) => {
    const { content } = await (await daemon(connectionId)).backups.download({ name });
    saveFile(name, content);
  });
  const remove = useAction(async (name: string) => {
    await (await daemon(connectionId)).backups.remove({ name });
    setDeleting(null);
    reload();
  });

  return (
    <SettingsPage>
      <PassphraseSection
        connectionId={connectionId}
        hasPassphrase={state.hasPassphrase}
        onSaved={reload}
      />

      <SettingsSection
        data-setting="backup-schedule"
        title="Making backups"
        description="A backup holds every app's settings and secrets, the team and its roles. It doesn't hold the apps' folders: keep those in Git."
      >
        <SettingsRow
          title="Back up now"
          description={
            state.hasPassphrase
              ? "Saved on the engine's computer, in its data folder."
              : "Set a passphrase first."
          }
          control={
            <Button
              disabled={!state.hasPassphrase || create.pending}
              onClick={() => void create.run()}
            >
              <HardDriveDownloadIcon />
              <SwapLabel
                show={create.pending ? "Backing up…" : "Back up now"}
                all={["Back up now", "Backing up…"]}
              />
            </Button>
          }
        >
          {create.error && <Alert tone="error">{create.error}</Alert>}
        </SettingsRow>
        <SettingsRow
          title="Every day"
          description={
            state.settings.dailyAt
              ? `At ${state.settings.dailyAt}, ${state.timeZone} time${state.nextRunAt ? ` · next ${relativeTime(state.nextRunAt)}` : ""}.`
              : "Off: backups are made only by hand."
          }
          control={
            <Select<string>
              aria-label="Back up every day at"
              value={state.settings.dailyAt ?? "off"}
              disabled={settings.pending}
              onValueChange={(v) =>
                void settings.run({ ...state.settings, dailyAt: v === "off" ? null : v })
              }
              options={[
                { value: "off", label: "Off" },
                ...TIMES.map((t) => ({ value: t, label: t })),
              ]}
            />
          }
        >
          {state.lastError && (
            <Alert tone="error">The last scheduled backup failed: {state.lastError}</Alert>
          )}
        </SettingsRow>
        <SettingsRow
          title="Keep"
          description="Older backups are deleted after each new one."
          control={
            <Select<string>
              aria-label="Backups to keep"
              value={String(state.settings.keep)}
              disabled={settings.pending}
              onValueChange={(v) => void settings.run({ ...state.settings, keep: Number(v) })}
              options={[...new Set([3, 7, 14, 30, state.settings.keep])]
                .sort((a, b) => a - b)
                .map((n) => ({ value: String(n), label: `The newest ${n}` }))}
            />
          }
        />
        {settings.error && <Alert tone="error">{settings.error}</Alert>}
      </SettingsSection>

      <SettingsSection data-setting="backup-list" title="Backups">
        {state.backups.length === 0 ? (
          <p className="px-4 py-3.5 text-sm text-muted-foreground">No backups yet.</p>
        ) : (
          state.backups.map((b) => (
            <SettingsRow
              key={b.name}
              title={<span className="tabular-nums">{when.format(b.createdAt)}</span>}
              description={`${formatBytes(b.size)} · ${b.trigger === "scheduled" ? "Daily" : "By hand"} · ${relativeTime(b.createdAt)}`}
              control={
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={download.pending}
                    onClick={() => void download.run(b.name)}
                  >
                    <DownloadIcon />
                    Download
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setRestoring({ name: b.name, label: when.format(b.createdAt) })}
                  >
                    <ArchiveRestoreIcon />
                    Restore
                  </Button>
                  <Button
                    variant="ghost-muted"
                    size="icon-sm"
                    aria-label={`Delete the backup of ${when.format(b.createdAt)}`}
                    onClick={() => setDeleting(b)}
                  >
                    <Trash2Icon />
                  </Button>
                </div>
              }
            />
          ))
        )}
        <SettingsRow
          title="Restore from a file"
          description="A .selfhost-backup file, from this engine or another one."
          control={
            <>
              <input
                ref={file}
                type="file"
                accept=".selfhost-backup"
                className="hidden"
                onChange={(e) => {
                  const picked = e.currentTarget.files?.[0];
                  e.currentTarget.value = "";
                  if (!picked) return;
                  void picked.arrayBuffer().then((buf) => {
                    let binary = "";
                    const bytes = new Uint8Array(buf);
                    for (let i = 0; i < bytes.length; i += 0x8000) {
                      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
                    }
                    setRestoring({ content: btoa(binary), label: picked.name });
                  });
                }}
              />
              <Button variant="outline" size="sm" onClick={() => file.current?.click()}>
                <UploadIcon />
                Choose a file…
              </Button>
            </>
          }
        />
        {(download.error ?? remove.error) && (
          <Alert tone="error">{download.error ?? remove.error}</Alert>
        )}
      </SettingsSection>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete the backup of ${deleting ? when.format(deleting.createdAt) : ""}?`}
        description="It's removed from the engine's computer. Copies you downloaded are kept."
        confirmLabel="Delete backup"
        pendingLabel="Deleting…"
        pending={remove.pending}
        onConfirm={() => deleting && void remove.run(deleting.name)}
      />
      <RestoreDialog
        connectionId={connectionId}
        target={restoring}
        onClose={() => setRestoring(null)}
      />
    </SettingsPage>
  );
}

function PassphraseSection({
  connectionId,
  hasPassphrase,
  onSaved,
}: {
  connectionId: string;
  hasPassphrase: boolean;
  onSaved(): void;
}) {
  const [editing, setEditing] = useState(!hasPassphrase);
  const [first, setFirst] = useState("");
  const [again, setAgain] = useState("");
  const save = useAction(async () => {
    await (await daemon(connectionId)).backups.setPassphrase({ passphrase: first });
    setFirst("");
    setAgain("");
    setEditing(false);
    onSaved();
  });
  const problem =
    first.length > 0 && first.length < 8
      ? "Use at least 8 characters."
      : again.length > 0 && again !== first
        ? "The two don't match."
        : null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (first.length >= 8 && first === again) void save.run();
  };
  return (
    <SettingsSection
      data-setting="backup-passphrase"
      title="Passphrase"
      description="Backups are sealed with it. Keep it somewhere safe: a backup can't be restored without it, and nobody can recover it."
    >
      {editing ? (
        <form onSubmit={submit} className="flex flex-col gap-3 px-4 py-3.5">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex w-56 flex-col gap-1.5 text-xs font-medium">
              Passphrase
              <Input
                type="password"
                autoComplete="new-password"
                value={first}
                onChange={(e) => setFirst(e.target.value)}
              />
            </label>
            <label className="flex w-56 flex-col gap-1.5 text-xs font-medium">
              Type it again
              <Input
                type="password"
                autoComplete="new-password"
                value={again}
                onChange={(e) => setAgain(e.target.value)}
              />
            </label>
            <Button type="submit" disabled={first.length < 8 || first !== again || save.pending}>
              <SwapLabel
                show={save.pending ? "Saving…" : "Save passphrase"}
                all={["Save passphrase", "Saving…"]}
              />
            </Button>
            {hasPassphrase && (
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
          <p className="min-h-4 text-xs text-destructive-foreground">
            {problem ?? save.error ?? ""}
          </p>
        </form>
      ) : (
        <SettingsRow
          title="Set"
          description="New backups are sealed with it. Older backups still need the passphrase they were made with."
          control={
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              Change
            </Button>
          }
        />
      )}
    </SettingsSection>
  );
}

/** Restore a backup: what it replaces, its passphrase, then the engine restarts on it. */
function RestoreDialog({
  connectionId,
  target,
  onClose,
}: {
  connectionId: string;
  target: { name?: string; content?: string; label: string } | null;
  onClose(): void;
}) {
  const connections = useRemote(connectionsAtom);
  const local = connections.find((c) => c.id === connectionId)?.kind === "local";
  const [passphrase, setPassphrase] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const restore = useAction(async () => {
    if (!target) return;
    const result = await (
      await daemon(connectionId)
    ).backups.restore({
      ...(target.name ? { name: target.name } : { content: target.content }),
      passphrase,
    });
    setDone(result.workspace);
    // The engine shuts down to start on the restored data; on this computer, start it again.
    if (local) {
      await new Promise((r) => setTimeout(r, 2500));
      await (await connectBroker()).local.start().catch(() => undefined);
    }
    window.location.reload();
  });
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !restore.pending) {
          setPassphrase("");
          onClose();
        }
      }}
      title={`Restore ${target?.label ?? ""}?`}
      description="Everything in this workspace is replaced with the backup: apps, their settings and secrets, the team. Every app stops, then the engine restarts on the backup."
      footer={
        <>
          <Button variant="ghost" disabled={restore.pending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={!passphrase || restore.pending}
            onClick={() => void restore.run()}
          >
            <SwapLabel
              show={done ? "Restarting…" : restore.pending ? "Restoring…" : "Restore backup"}
              all={["Restore backup", "Restoring…", "Restarting…"]}
            />
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2 px-5 pb-2">
        <label className="flex flex-col gap-1.5 text-xs font-medium">
          The backup's passphrase
          <Input
            type="password"
            autoComplete="off"
            aria-invalid={restore.error ? true : undefined}
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
          />
        </label>
        <p className="min-h-4 text-xs text-destructive-foreground">{restore.error ?? ""}</p>
      </div>
    </Dialog>
  );
}
