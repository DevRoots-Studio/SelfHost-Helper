import type { Automation, GitWatchMode, Schedule, Service } from "@selfhost/contracts";
import { RefreshCwIcon, RocketIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";
import {
  Alert,
  Button,
  Input,
  Select,
  SettingsRow,
  SettingsSection,
  SwapLabel,
  type SelectOption,
} from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { count } from "../../../lib/count";
import { relativeTime } from "../../../lib/relative-time";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { automationAtom, deploymentsAtom } from "../atoms";
import { Titled, useSavedNote } from "./saved-note";
import { WebhookRows } from "./webhook-rows";

/**
 * Automatic deployments (ADR-0034, ADR-0048): deploy new commits from the app's Git remote, and
 * redeploy it on a schedule. Each part has its own permissions, as the engine checks them.
 */
export function AutomationSection({
  connectionId,
  service,
}: {
  connectionId: string;
  service: Service;
}) {
  const key = `${connectionId}:${service.id}` as const;
  const automation = useRemote(automationAtom(key));
  const { can } = useMe(connectionId);
  const saved = useSavedNote();
  const reload = (deployed = false) => {
    refresh(automationAtom(key));
    if (deployed) refresh(deploymentsAtom(key));
  };
  return (
    <SettingsSection>
      <GitRows
        connectionId={connectionId}
        service={service}
        git={automation.git}
        editable={can("PROJECT_EDIT") && can("SERVICE_DEPLOY")}
        canDeploy={can("SERVICE_DEPLOY")}
        saved={saved}
        reload={reload}
      />
      <ScheduleRows
        connectionId={connectionId}
        service={service}
        state={automation.schedule}
        editable={can("SCHEDULES_MANAGE") && can("SERVICE_DEPLOY")}
        saved={saved}
        reload={reload}
      />
    </SettingsSection>
  );
}

type Saved = ReturnType<typeof useSavedNote>;

const MODE_OPTIONS: readonly SelectOption<GitWatchMode>[] = [
  { value: "off", label: "Off" },
  { value: "deploy", label: "Pull and deploy them" },
  { value: "notify", label: "Tell me, deploy by hand" },
];

const INTERVALS = [1, 5, 15, 30, 60, 360, 1440] as const;
const intervalLabel = (m: number) =>
  m < 60 ? count(m, "minute", "minutes") : count(m / 60, "hour", "hours");

function GitRows({
  connectionId,
  service,
  git,
  editable,
  canDeploy,
  saved,
  reload,
}: {
  connectionId: string;
  service: Service;
  git: Automation["git"];
  editable: boolean;
  canDeploy: boolean;
  saved: Saved;
  reload(deployed?: boolean): void;
}) {
  const [branch, setBranch] = useState(git.branch ?? "");
  const save = useAction(
    async (
      setting: string,
      patch: Partial<{ mode: GitWatchMode; branch: string | null; intervalMinutes: number }>,
    ) => {
      await (
        await daemon(connectionId)
      ).automation.setGit({
        id: service.id,
        mode: git.mode,
        branch: git.branch,
        intervalMinutes: git.intervalMinutes,
        ...patch,
      });
      reload();
      saved.show(setting);
    },
  );
  const check = useAction(async () => {
    await (await daemon(connectionId)).automation.check({ id: service.id });
    reload();
  });
  const deploy = useAction(async () => {
    await (await daemon(connectionId)).automation.deployPending({ id: service.id });
    reload(true);
  });
  const saveBranch = () => {
    const next = branch.trim() || null;
    if (next !== git.branch) void save.run("git-branch", { branch: next });
  };
  const intervals: SelectOption<string>[] = [
    ...new Set<number>([...INTERVALS, git.intervalMinutes]),
  ]
    .sort((a, b) => a - b)
    .map((m) => ({ value: String(m), label: intervalLabel(m) }));
  const busy = save.pending || check.pending || deploy.pending;

  return (
    <>
      <SettingsRow
        data-setting="git-deploy"
        title={<Titled saved={saved.is("git-deploy")}>New commits on Git</Titled>}
        description="When the branch this app follows gets new commits on its remote. Only ever fast-forwards: uncommitted changes in the folder are never touched."
        control={
          <Select<GitWatchMode>
            aria-label="New commits on Git"
            value={git.mode}
            disabled={!editable || busy}
            onValueChange={(mode) => void save.run("git-deploy", { mode })}
            options={MODE_OPTIONS}
          />
        }
      />
      {git.mode !== "off" && (
        <>
          <SettingsRow
            data-setting="git-branch"
            title={<Titled saved={saved.is("git-branch")}>Branch</Titled>}
            description={
              git.tracking
                ? `Follows ${git.tracking}. Leave empty to follow the branch the folder tracks.`
                : "Leave empty to follow the branch the folder tracks."
            }
            control={
              <Input
                size="sm"
                aria-label="Branch"
                className="w-44 font-mono"
                placeholder="Tracked branch"
                value={branch}
                disabled={!editable || busy}
                onChange={(e) => setBranch(e.target.value)}
                onBlur={saveBranch}
                onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
                  if (e.key === "Enter") saveBranch();
                  if (e.key === "Escape") setBranch(git.branch ?? "");
                }}
              />
            }
          />
          <SettingsRow
            data-setting="git-interval"
            title={<Titled saved={saved.is("git-interval")}>Check every</Titled>}
            description="Asking the remote only fetches branch names, so frequent checks are cheap."
            control={
              <Select<string>
                aria-label="Check every"
                value={String(git.intervalMinutes)}
                disabled={!editable || busy}
                onValueChange={(v) => void save.run("git-interval", { intervalMinutes: Number(v) })}
                options={intervals}
              />
            }
          />
          <SettingsRow
            title="Last check"
            description={
              <span className="tabular-nums">
                {git.lastCheckedAt ? relativeTime(git.lastCheckedAt) : "Not checked yet"}
                {git.nextCheckAt ? ` · next ${relativeTime(git.nextCheckAt)}` : ""}
              </span>
            }
            control={
              <Button
                variant="outline"
                size="sm"
                disabled={!canDeploy || busy}
                onClick={() => void check.run()}
              >
                <RefreshCwIcon className={check.pending ? "animate-spin" : undefined} />
                <SwapLabel
                  show={check.pending ? "Checking…" : "Check now"}
                  all={["Check now", "Checking…"]}
                />
              </Button>
            }
          />
          {git.pending && git.pending.count > 0 && (
            <SettingsRow
              title={`${count(git.pending.count, "new commit", "new commits")} waiting`}
              description={
                <span className="break-all">
                  <span className="font-mono">{git.pending.latest.commit.slice(0, 7)}</span>{" "}
                  {git.pending.latest.subject}
                </span>
              }
              control={
                <Button size="sm" disabled={!canDeploy || busy} onClick={() => void deploy.run()}>
                  <RocketIcon />
                  <SwapLabel
                    show={deploy.pending ? "Deploying…" : "Pull and deploy"}
                    all={["Pull and deploy", "Deploying…"]}
                  />
                </Button>
              }
            />
          )}
          {git.error && (
            <div className="py-3">
              <Alert tone="error">{git.error}</Alert>
            </div>
          )}
          <WebhookRows
            connectionId={connectionId}
            serviceId={service.id}
            webhook={git.webhook}
            editable={editable}
          />
        </>
      )}
      {(save.error ?? check.error ?? deploy.error) && (
        <div className="py-3">
          <Alert tone="error">{save.error ?? check.error ?? deploy.error}</Alert>
        </div>
      )}
    </>
  );
}

type Kind = "off" | Schedule["kind"];

const KIND_OPTIONS: readonly SelectOption<Kind>[] = [
  { value: "off", label: "Off" },
  { value: "daily", label: "Every day" },
  { value: "weekly", label: "Every week" },
  { value: "cron", label: "Custom (cron)" },
];

const WEEKDAYS: readonly SelectOption<string>[] = Array.from({ length: 7 }, (_, d) => ({
  value: String(d),
  // 2023-01-01 was a Sunday.
  label: new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(new Date(2023, 0, 1 + d)),
}));

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** The schedule as the form edits it: every field kept, so switching kinds doesn't lose any. */
interface Draft {
  kind: Kind;
  time: string;
  day: string;
  expression: string;
}

function draftOf(schedule: Schedule | null): Draft {
  return {
    kind: schedule?.kind ?? "off",
    time: schedule && schedule.kind !== "cron" ? schedule.time : "03:00",
    day: schedule?.kind === "weekly" ? String(schedule.day) : "0",
    expression: schedule?.kind === "cron" ? schedule.expression : "0 3 * * *",
  };
}

function scheduleOf(d: Draft): Schedule | null {
  switch (d.kind) {
    case "off":
      return null;
    case "daily":
      return { kind: "daily", time: d.time };
    case "weekly":
      return { kind: "weekly", day: Number(d.day), time: d.time };
    case "cron":
      return { kind: "cron", expression: d.expression.trim() };
  }
}

function ScheduleRows({
  connectionId,
  service,
  state,
  editable,
  saved,
  reload,
}: {
  connectionId: string;
  service: Service;
  state: Automation["schedule"];
  editable: boolean;
  saved: Saved;
  reload(): void;
}) {
  const [draft, setDraft] = useState(() => draftOf(state.schedule));
  const current = JSON.stringify(state.schedule);
  const changed = JSON.stringify(scheduleOf(draft)) !== current;
  const save = useAction(async () => {
    await (
      await daemon(connectionId)
    ).automation.setSchedule({ id: service.id, schedule: scheduleOf(draft) });
    reload();
    saved.show("schedule");
  });
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const disabled = !editable || save.pending;

  return (
    <>
      <SettingsRow
        data-setting="schedule"
        title={<Titled saved={saved.is("schedule")}>Redeploy on a schedule</Titled>}
        description={`Restarts the app from its saved setup at set times, in this engine's time zone (${state.timeZone}). Skipped while the app is stopped.`}
        control={
          <Select<Kind>
            aria-label="Redeploy on a schedule"
            value={draft.kind}
            disabled={disabled}
            onValueChange={(kind) => set({ kind })}
            options={KIND_OPTIONS}
          />
        }
      />
      {draft.kind === "weekly" && (
        <SettingsRow
          title="Day"
          control={
            <Select<string>
              aria-label="Day"
              value={draft.day}
              disabled={disabled}
              onValueChange={(day) => set({ day })}
              options={WEEKDAYS}
            />
          }
        />
      )}
      {(draft.kind === "daily" || draft.kind === "weekly") && (
        <SettingsRow
          title="Time"
          control={
            <Input
              size="sm"
              type="time"
              aria-label="Time"
              className="w-32 tabular-nums"
              value={draft.time}
              disabled={disabled}
              onChange={(e) => set({ time: e.target.value })}
            />
          }
        />
      )}
      {draft.kind === "cron" && (
        <SettingsRow
          title="Cron expression"
          description="Minute, hour, day of the month, month and day of the week, like 0 3 * * 1-5."
          control={
            <Input
              size="sm"
              aria-label="Cron expression"
              className="w-44 font-mono"
              value={draft.expression}
              disabled={disabled}
              onChange={(e) => set({ expression: e.target.value })}
            />
          }
        />
      )}
      {changed ? (
        <div className="flex justify-end gap-2 py-3">
          <Button
            variant="ghost"
            size="sm"
            disabled={save.pending}
            onClick={() => setDraft(draftOf(state.schedule))}
          >
            Cancel
          </Button>
          <Button size="sm" disabled={disabled} onClick={() => void save.run()}>
            <SwapLabel
              show={save.pending ? "Saving…" : "Save schedule"}
              all={["Save schedule", "Saving…"]}
            />
          </Button>
        </div>
      ) : (
        state.schedule && (
          <SettingsRow
            title="Next run"
            description={
              <span className="tabular-nums">
                {state.nextRunAt ? when.format(state.nextRunAt) : "Not planned"}
                {state.lastRunAt ? ` · last ran ${relativeTime(state.lastRunAt)}` : ""}
                {state.lastResult ? ` · ${state.lastResult}` : ""}
              </span>
            }
          />
        )
      )}
      {save.error && (
        <div className="py-3">
          <Alert tone="error">{save.error}</Alert>
        </div>
      )}
    </>
  );
}
