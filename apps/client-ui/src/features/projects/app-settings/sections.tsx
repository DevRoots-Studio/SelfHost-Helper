import type { EnvVar, Project, Service } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CopyIcon, LockIcon, PlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { Suspense, useEffect, useRef, useState } from "react";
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
  SwapLabel,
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
import { closeAppSettings, holdUnsaved } from "./app-settings-state";
import { Titled, useSavedNote } from "./saved-note";
import { PortRow } from "./port-row";
import { ExposureRow } from "./exposure-row";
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
  const saved = useSavedNote();
  const save = useAction(
    async (
      setting: string,
      patch: { name?: string; color?: string | null; icon?: string | null },
    ) => {
      await (await daemon(connectionId)).projects.update({ id: project.id, ...patch });
      refresh(projectsAtom(connectionId));
      saved.show(setting);
    },
  );
  const [nameMissing, setNameMissing] = useState(false);
  // W3: typed text saves on Enter or when it loses focus, and says so.
  const commitName = () => {
    setNameMissing(!name.trim());
    if (name.trim() && name.trim() !== project.name) void save.run("name", { name: name.trim() });
  };
  return (
    <SettingsSection>
      <SettingsRow
        data-setting="name"
        title={<Titled saved={saved.is("name")}>Name</Titled>}
        control={
          <Input
            size="sm"
            className="w-64"
            value={name}
            maxLength={80}
            aria-invalid={nameMissing || undefined}
            onChange={(e) => {
              setName(e.target.value);
              setNameMissing(false);
            }}
            onBlur={commitName}
            onKeyDown={(e) => e.key === "Enter" && commitName()}
            start={<AppIcon project={project} />}
          />
        }
      >
        {nameMissing && <p className="text-xs text-destructive-foreground">Give the app a name.</p>}
      </SettingsRow>
      <SettingsRow
        data-setting="color"
        title={<Titled saved={saved.is("color")}>Color</Titled>}
        description="Shown on its icon."
      >
        <ColorPicker
          value={project.color}
          onChange={(color) => void save.run("color", { color })}
        />
      </SettingsRow>
      <SettingsRow data-setting="icon" title={<Titled saved={saved.is("icon")}>Icon</Titled>}>
        <IconPicker
          icons={APP_ICONS}
          value={project.icon}
          color={colorValue(project.color, "var(--foreground)")}
          onChange={(icon) => void save.run("icon", { icon })}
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

const same = (a: readonly Row[], b: readonly Row[]) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Environment variables: a set that's only valid together, so one form with one Save (W3).
 * Leaving it with unsaved rows asks first (W1); someone else's save never replaces the rows
 * being edited (W2); what's wrong is said on Save, not by a disabled button (I2).
 */
export function EnvSection({ connectionId, service }: { connectionId: string; service: Service }) {
  const atom = envAtom(`${connectionId}:${service.id}`);
  const saved = useRemote(atom);
  const { can } = useMe(connectionId);
  const editable = can("ENV_EDIT");
  const [rows, setRows] = useState<Row[]>(() => toRows(saved));
  const [base, setBase] = useState(saved);
  const [done, setDone] = useState(false);
  const [theirs, setTheirs] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const form = useRef<HTMLDivElement>(null);
  const ours = useRef(false);
  const dirty = !same(rows, toRows(base));
  // A new saved copy: ours (just saved) or nobody's edits in the way → take it quietly.
  if (saved !== base) {
    setBase(saved);
    if (ours.current || !dirty) {
      ours.current = false;
      setRows(toRows(saved));
    } else {
      setTheirs(true);
    }
  }
  const save = useAction(async () => {
    ours.current = true;
    await (
      await daemon(connectionId)
    ).services.setEnv({
      id: service.id,
      vars: rows
        .filter((r) => r.key.trim())
        .map((r) => ({ key: r.key.trim(), value: r.keep ? null : r.value, secret: r.secret })),
    });
    refresh(atom);
    setTheirs(false);
    setDone(true);
    return true;
  });
  const restart = useAction(async () => {
    await (await daemon(connectionId)).services.deploy({ id: service.id });
    refresh(projectsAtom(connectionId));
    setDone(false);
  });
  const update = (i: number, patch: Partial<Row>) => {
    setDone(false);
    setProblem(null);
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };

  /** I2: say what's wrong next to the rows and focus the first bad name; else save. */
  const submit = async (): Promise<boolean> => {
    const bad = rows.findIndex(
      (r) => (r.key.trim() && !KEY.test(r.key.trim())) || (!r.key.trim() && r.value),
    );
    if (bad !== -1) {
      const r = rows[bad]!;
      setProblem(
        r.key.trim()
          ? `"${r.key.trim()}" can't be a name: use letters, digits and _, not starting with a digit.`
          : `Give setting ${bad + 1} a name, or remove it.`,
      );
      form.current?.querySelectorAll<HTMLInputElement>("input[data-env-key]")[bad]?.focus();
      return false;
    }
    setProblem(null);
    return (await save.run()) === true;
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    holdUnsaved(dirty ? { name: "environment variables", save: () => submitRef.current() } : null);
  }, [dirty]);
  useEffect(() => () => holdUnsaved(null), []);

  const running = service.status === "running" || service.status === "starting";
  return (
    <SettingsSection>
      <div ref={form} data-setting="env" className="flex flex-col gap-2 py-3">
        {theirs && (
          <Alert
            tone="warning"
            action={
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setTheirs(false)}>
                  Keep editing
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setRows(toRows(saved));
                    setTheirs(false);
                  }}
                >
                  Load theirs
                </Button>
              </div>
            }
          >
            Someone else saved these variables. Saving yours replaces theirs.
          </Alert>
        )}
        {rows.length === 0 && (
          <p className="px-1 py-2 text-sm text-muted-foreground">
            Settings you add here reach the app as environment variables, like PORT.
          </p>
        )}
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2 phone:flex-wrap phone:pb-4">
            <Input
              data-env-key
              aria-label={`Name of setting ${i + 1}`}
              size="sm"
              className="w-48 shrink-0 font-mono phone:w-auto phone:min-w-0 phone:flex-1"
              value={r.key}
              disabled={!editable}
              placeholder="NAME"
              aria-invalid={!!r.key.trim() && !KEY.test(r.key.trim())}
              aria-describedby="env-problem"
              onChange={(e) => update(i, { key: e.target.value })}
            />
            <Input
              aria-label={`Value of ${r.key.trim() || `setting ${i + 1}`}`}
              size="sm"
              type={r.secret ? "password" : "text"}
              autoComplete="off"
              autoCapitalize="none"
              className="font-mono phone:order-2"
              value={r.value}
              placeholder={r.keep ? "Hidden. Type to replace it" : "value"}
              disabled={!editable}
              start={r.secret ? <LockIcon /> : undefined}
              onChange={(e) => update(i, { value: e.target.value, keep: false })}
            />
            <Tooltip content={r.secret ? "Secret: encrypted, hidden in logs" : "Mark as secret"}>
              <span className="flex items-center phone:order-3 phone:w-full phone:justify-between">
                <span aria-hidden className="hidden text-sm text-muted-foreground phone:inline">
                  Secret, hidden in logs
                </span>
                <Switch
                  aria-label={`Keep ${r.key.trim() || `setting ${i + 1}`} secret`}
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
                className="phone:order-1"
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
        <p id="env-problem" className="text-xs text-destructive-foreground empty:hidden">
          {problem}
        </p>
        {save.error && <Alert tone="error">{save.error}</Alert>}
        <div role="status">
          {done && !save.pending && (
            // W3: the notice that says a restart is needed has the Restart button in it.
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-success/24 bg-success/6 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">
                {running
                  ? "Saved. The app uses the new values after a restart."
                  : "Saved. The app uses them the next time it starts."}
              </span>
              {running && can("SERVICE_DEPLOY") && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={restart.pending}
                  onClick={() => void restart.run()}
                >
                  <SwapLabel
                    show={restart.pending ? "Restarting…" : "Restart app"}
                    all={["Restart app", "Restarting…"]}
                  />
                </Button>
              )}
            </div>
          )}
        </div>
        {restart.error && <Alert tone="error">{restart.error}</Alert>}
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
            <Button size="sm" onClick={() => void submit()} disabled={save.pending}>
              <SwapLabel
                show={save.pending ? "Saving…" : "Save variables"}
                all={["Save variables", "Saving…"]}
              />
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
  database = false,
}: {
  connectionId: string;
  projectId: string;
  name: string;
  /** A database: its data (a Docker volume) can go too, or be kept (ADR-0053). */
  database?: boolean;
}) {
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [deleteData, setDeleteData] = useState(false);
  const remove = useAction(async () => {
    await (await daemon(connectionId)).projects.delete({ id: projectId, deleteData });
    refresh(projectsAtom(connectionId));
    closeAppSettings();
    await navigate({ to: "/w/$connectionId", params: { connectionId } });
  });
  return (
    <SettingsSection>
      <SettingsRow
        data-setting="remove"
        title="Remove this app"
        description={
          database
            ? "Stops it and forgets its settings and history."
            : "Stops it and forgets its settings and history. Your folder and its files are not touched."
        }
        control={
          <Button variant="destructive-outline" size="sm" onClick={() => setConfirming(true)}>
            <Trash2Icon />
            Remove…
          </Button>
        }
      />
      {database && (
        <SettingsRow
          data-setting="remove-data"
          title="Delete its data too"
          description={
            deleteData
              ? "Everything stored in it is deleted with it. This can't be undone."
              : "Its data is kept in Docker, so a database added again can't use it, but nothing is lost."
          }
          control={
            <Switch
              aria-label="Delete its data too"
              checked={deleteData}
              onCheckedChange={setDeleteData}
            />
          }
        />
      )}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Remove ${name}?`}
        description={
          database
            ? deleteData
              ? "It stops right away, and everything stored in it is deleted. This can't be undone."
              : "It stops right away. Its settings, logs and history are deleted; its data is kept in Docker."
            : "It stops right away. Its settings, logs and history are deleted. Your folder stays as it is."
        }
        confirmLabel="Remove app"
        pendingLabel="Removing…"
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
  projectId,
  projectSlug,
  service,
}: {
  connectionId: string;
  projectId: string;
  projectSlug: string;
  service: Service;
}) {
  const { can } = useMe(connectionId);
  const editable = can("PROJECT_EDIT");
  const [copied, setCopied] = useState(false);
  const saved = useSavedNote();
  const save = useAction(
    async (
      setting: string,
      patch: { restartPolicy?: Service["restartPolicy"]; autoStart?: boolean },
    ) => {
      await (await daemon(connectionId)).services.update({ id: service.id, ...patch });
      refresh(projectsAtom(connectionId));
      saved.show(setting);
    },
  );
  return (
    <SettingsSection>
      <SettingsRow
        data-setting="restarts"
        title={<Titled saved={saved.is("restarts")}>Restart</Titled>}
        description="What happens when the app stops by itself. Applies the next time it starts."
        control={
          <Select<Service["restartPolicy"]>
            aria-label="Restart"
            value={service.restartPolicy}
            disabled={!editable || save.pending}
            onValueChange={(restartPolicy) => void save.run("restarts", { restartPolicy })}
            options={RESTART_OPTIONS}
          />
        }
      />
      <SettingsRow
        data-setting="autostart"
        title={<Titled saved={saved.is("autostart")}>Start with the computer</Titled>}
        description="Starts the app whenever SelfHost Helper's engine starts."
        control={
          <Switch
            aria-label="Start with the computer"
            checked={service.autoStart}
            disabled={!editable || save.pending}
            onCheckedChange={(autoStart) => void save.run("autostart", { autoStart })}
          />
        }
      />
      <RuntimeRows connectionId={connectionId} service={service} editable={editable} />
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
            <SwapLabel show={copied ? "Copied" : "Copy path"} all={["Copy path", "Copied"]} />
          </Button>
        }
      />
      {service.port !== null && (
        <Suspense fallback={null}>
          <PortRow connectionId={connectionId} service={service} editable={editable} />
        </Suspense>
      )}
      {service.port !== null && (
        <ExposureRow
          connectionId={connectionId}
          projectId={projectId}
          projectSlug={projectSlug}
          service={service}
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
