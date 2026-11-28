import type { EnvVar, Project, Service } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { LockIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";
import {
  Alert,
  Button,
  ColorPicker,
  ConfirmDialog,
  IconPicker,
  Input,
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
import { envAtom, projectAtom, projectsAtom } from "../atoms";
import { TabPage } from "./project-layout";

/** The app's settings (environment variables) and removing the app. */
export function SettingsTab({
  connectionId,
  projectId,
}: {
  connectionId: string;
  projectId: string;
}) {
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const { can } = useMe(connectionId);
  const service = project?.services[0];
  if (!project) return null;
  return (
    <TabPage>
      <div className="flex max-w-3xl flex-col gap-8">
        {can("PROJECT_EDIT") && (
          <LookSection key={project.id} connectionId={connectionId} project={project} />
        )}
        {service && can("ENV_VIEW") && <EnvSection connectionId={connectionId} service={service} />}
        {can("PROJECT_DELETE") && (
          <RemoveSection connectionId={connectionId} projectId={project.id} name={project.name} />
        )}
      </div>
    </TabPage>
  );
}

/** Name, color and icon: how the app shows in the sidebar and around the app. */
function LookSection({ connectionId, project }: { connectionId: string; project: Project }) {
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
    <SettingsSection
      title="Appearance"
      description="How this app looks in the sidebar and on its page."
    >
      <SettingsRow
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
      <SettingsRow title="Color">
        <ColorPicker value={project.color} onChange={(color) => void save.run({ color })} />
      </SettingsRow>
      <SettingsRow title="Icon">
        <IconPicker
          icons={APP_ICONS}
          value={project.icon}
          color={colorValue(project.color, "var(--foreground)")}
          onChange={(icon) => void save.run({ icon })}
        />
      </SettingsRow>
      {save.error && (
        <div className="px-4 py-3">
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

function EnvSection({ connectionId, service }: { connectionId: string; service: Service }) {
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
    <SettingsSection
      title="Environment"
      description="Values your app reads from its environment. Changes apply the next time it starts. PORT is set for you."
    >
      <div className="flex flex-col gap-2 p-3">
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

function RemoveSection({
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
    await navigate({ to: "/w/$connectionId", params: { connectionId } });
  });
  return (
    <SettingsSection title="Danger zone">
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
