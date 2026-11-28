import type { EnvVar, Project, Service } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CopyIcon, LockIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { Suspense, useState } from "react";
import {
  Alert,
  Button,
  ColorPicker,
  ConfirmDialog,
  IconPicker,
  Input,
  Select,
  SettingsRow,
  SettingsSection,
  Switch,
  Tooltip,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { colorValue } from "../../../lib/palette";
import { APP_ICONS, AppIcon } from "../app-icon";
import { envAtom, projectsAtom } from "../atoms";
import { closeAppSettings } from "./app-settings-state";
import { RuntimeRows } from "./runtime-rows";

/** Name, color and icon: how the app shows in the sidebar and around the app. */
export function GeneralSection({
  connectionId,
  project,
}: {
  connectionId: string;
  project: Project;
}) {
  const [name, setName] = useState(project.name);
  const save = useAction(
    async (patch: { name?: string; color?: string | null; icon?: string | null }) => {
      await (await daemon(connectionId)).projects.update({ id: project.id, ...patch });
      refresh(projectsAtom(connectionId));
    },
  );
  const commitName = () => {
    if (name.trim() && name.trim() !== project.name) void save.run({ name: name.trim() });
  };
  return (
    <SettingsSection>
      <SettingsRow
        data-setting="name"
        title="Name"
        control={
          <Input
            size="sm"
            className="w-64"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => e.key === "Enter" && commitName()}
            start={<AppIcon project={project} />}
          />
        }
      />
      <SettingsRow
        data-setting="color"
        title="Color"
        description="Shown on its icon in the sidebar."
      >
        <ColorPicker value={project.color} onChange={(color) => void save.run({ color })} />
      </SettingsRow>
      <SettingsRow data-setting="icon" title="Icon">
        <IconPicker
          icons={APP_ICONS}
          value={project.icon}
          color={colorValue(project.color, "var(--foreground)")}
          onChange={(icon) => void save.run({ icon })}
        />
      </SettingsRow>
      {save.error && (
        <div className="py-3">
          <Alert tone="error">{save.error}</Alert>
        </div>
      )}
    </SettingsSection>
  );
}

interface Row {
  key: string;
  value: string;
  secret: boolean;
  /** A stored secret the user hasn't changed (its value isn't sent). */
  keep: boolean;
}

const toRows = (vars: readonly EnvVar[]): Row[] =>
  vars.map((v) => ({
    key: v.key,
    value: v.value ?? "",
    secret: v.secret,
    keep: v.secret && v.value === null,
  }));

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function EnvSection({ connectionId, service }: { connectionId: string; service: Service }) {
  const atom = envAtom(`${connectionId}:${service.id}`);
  const saved = useRemote(atom);
  const { can } = useMe(connectionId);
  const editable = can("ENV_EDIT");
  const [rows, setRows] = useState<Row[]>(() => toRows(saved));
  const [base, setBase] = useState(saved);
  const [done, setDone] = useState(false);
  // Someone else saved: start from their version (render-time sync, no effect).
  if (saved !== base) {
    setBase(saved);
    setRows(toRows(saved));
  }
  const save = useAction(async () => {
    await (
      await daemon(connectionId)
    ).services.setEnv({
      id: service.id,
      vars: rows
        .filter((r) => r.key.trim())
        .map((r) => ({ key: r.key.trim(), value: r.keep ? null : r.value, secret: r.secret })),
    });
    refresh(atom);
    setDone(true);
  });
  const update = (i: number, patch: Partial<Row>) => {
    setDone(false);
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  const invalid = rows.some((r) => r.key.trim() && !KEY.test(r.key.trim()));

  return (
    <SettingsSection>
      <div className="flex flex-col gap-2 py-3">
        {rows.length === 0 && (
          <p className="px-1 py-2 text-sm text-muted-foreground">No settings yet.</p>
        )}
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input
              aria-label="Name"
              size="sm"
              className="w-48 shrink-0 font-mono"
              value={r.key}
              disabled={!editable}
              placeholder="NAME"
              aria-invalid={!!r.key.trim() && !KEY.test(r.key.trim())}
              onChange={(e) => update(i, { key: e.target.value })}
            />
            <Input
              aria-label="Value"
              size="sm"
              type={r.secret ? "password" : "text"}
              autoComplete="off"
              className="font-mono"
              value={r.value}
              placeholder={r.keep ? "Hidden — type to replace" : "value"}
              disabled={!editable}
              start={r.secret ? <LockIcon /> : undefined}
              onChange={(e) => update(i, { value: e.target.value, keep: false })}
            />
            <Tooltip content={r.secret ? "Secret: encrypted, hidden in logs" : "Mark as secret"}>
              <span className="flex items-center">
                <Switch
                  aria-label="Secret"
                  checked={r.secret}
                  disabled={!editable || r.keep}
                  onCheckedChange={(secret) => update(i, { secret })}
                />
              </span>
            </Tooltip>
            {editable && (
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={`Remove ${r.key || "setting"}`}
                onClick={() => {
                  setDone(false);
                  setRows(rows.filter((_, j) => j !== i));
                }}
              >
                <XIcon />
              </Button>
            )}
          </div>
        ))}
        {invalid && (
          <Alert tone="error">
            Names may use letters, digits and _ and can't start with a digit.
          </Alert>
        )}
        {save.error && <Alert tone="error">{save.error}</Alert>}
        {done && !save.pending && (
          <Alert tone="success">Saved. Restart the app to use the new values.</Alert>
        )}
        {editable && (
          <div className="flex justify-between gap-2 pt-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setRows([...rows, { key: "", value: "", secret: false, keep: false }])}
            >
              <PlusIcon />
              Add setting
            </Button>
            <Button size="sm" onClick={() => void save.run()} disabled={invalid || save.pending}>
              {save.pending ? "Saving…" : "Save"}
            </Button>
          </div>
        )}
      </div>
    </SettingsSection>
  );
}

export function RemoveSection({
  connectionId,
  projectId,
  name,
}: {
  connectionId: string;
  projectId: string;
  name: string;
}) {
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const remove = useAction(async () => {
    await (await daemon(connectionId)).projects.delete({ id: projectId });
    refresh(projectsAtom(connectionId));
    closeAppSettings();
    await navigate({ to: "/w/$connectionId", params: { connectionId } });
  });
  return (
    <SettingsSection>
      <SettingsRow
        title="Remove this app"
        description="Stops it and forgets its settings and history. Your folder and its files are not touched."
        control={
          <Button variant="destructive-outline" size="sm" onClick={() => setConfirming(true)}>
            <Trash2Icon />
            Remove…
          </Button>
        }
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Remove ${name}?`}
        description="It stops right away. Its settings, logs and history are deleted. Your folder stays as it is."
        confirmLabel={remove.pending ? "Removing…" : "Remove app"}
        pending={remove.pending}
        error={remove.error}
        onConfirm={() => void remove.run()}
      />
    </SettingsSection>
  );
}

const RESTART_OPTIONS = [
  { value: "on-failure", label: "When it crashes" },
  { value: "always", label: "Always" },
  { value: "never", label: "Never" },
] as const;

/** How the app runs: restarts, starting with the computer, and where it lives. */
export function RunningSection({
  connectionId,
  service,
}: {
  connectionId: string;
  service: Service;
}) {
  const { can } = useMe(connectionId);
  const editable = can("PROJECT_EDIT");
  const [copied, setCopied] = useState(false);
  const save = useAction(
    async (patch: { restartPolicy?: Service["restartPolicy"]; autoStart?: boolean }) => {
      await (await daemon(connectionId)).services.update({ id: service.id, ...patch });
      refresh(projectsAtom(connectionId));
    },
  );
  return (
    <SettingsSection>
      <SettingsRow
        data-setting="restarts"
        title="Restart"
        description="What happens when the app stops by itself. Applies the next time it starts."
        control={
          <Select<Service["restartPolicy"]>
            aria-label="Restart"
            value={service.restartPolicy}
            disabled={!editable || save.pending}
            onValueChange={(restartPolicy) => void save.run({ restartPolicy })}
            options={RESTART_OPTIONS}
          />
        }
      />
      <SettingsRow
        data-setting="autostart"
        title="Start with the computer"
        description="Starts the app whenever SelfHost Helper's engine starts."
        control={
          <Switch
            aria-label="Start with the computer"
            checked={service.autoStart}
            disabled={!editable || save.pending}
            onCheckedChange={(autoStart) => void save.run({ autoStart })}
          />
        }
      />
      <Suspense fallback={null}>
        <RuntimeRows connectionId={connectionId} service={service} editable={editable} />
      </Suspense>
      <SettingsRow
        data-setting="folder"
        title="Folder"
        description={<span className="font-mono break-all">{service.source.path}</span>}
        control={
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(service.source.path);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            <CopyIcon />
            {copied ? "Copied" : "Copy path"}
          </Button>
        }
      />
      {service.port !== null && (
        <SettingsRow
          data-setting="port"
          title="Port"
          description="Given to the app as PORT. Fixed for as long as the app exists."
          control={<span className="font-mono text-sm">{service.port}</span>}
        />
      )}
      {save.error && (
        <div className="py-3">
          <Alert tone="error">{save.error}</Alert>
        </div>
      )}
    </SettingsSection>
  );
}
