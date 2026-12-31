import { RUNTIME_CHOICES } from "@selfhost/contracts";
import { PlusIcon, XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button, Field, Input, SegmentedControl, Select } from "../../../components/ui";
import {
  DEFAULT_START_TIMEOUT_SECONDS,
  type Listens,
  type PlanForm,
  type PlanProblem,
  type StepRow,
} from "./plan-form";

const RUNTIME_OPTIONS = [
  { value: "none", label: "None: programs on this computer" },
  ...RUNTIME_CHOICES.map((c) => ({ value: c.name, label: c.label })),
];

const LISTENS_OPTIONS: readonly { value: Listens; label: string }[] = [
  { value: "http", label: "A website or web API (HTTP)" },
  { value: "tcp", label: "Another kind of server (TCP)" },
  { value: "none", label: "Nothing: it works in the background" },
];

/** A choice and the short field that goes with it: side by side, or one over the other on a phone. */
const PAIR = "grid grid-cols-[minmax(0,1fr)_10rem] items-start gap-3 phone:grid-cols-1 phone:gap-5";

const LISTENS_HINT: Record<Listens, string> = {
  http: "It gets a port in the PORT setting. Write ${PORT} where the start command takes one.",
  tcp: "Game servers, databases, chat servers… It gets a port in PORT; write ${PORT} where the start command takes one, or set the app's port to the one it always uses.",
  none: "Bots, workers and scripts. It counts as started once it keeps running.",
};

/**
 * The fields of a {@link PlanForm}: what the app needs (a runtime), how it's installed, built and
 * started, and how it answers. The same in Add app (for an app nothing recognised, or a found
 * plan being changed) and in an app's settings.
 */
export function PlanFormFields({
  form,
  onChange,
  problem,
  disabled = false,
  saved,
}: {
  form: PlanForm;
  onChange(patch: Partial<PlanForm>): void;
  problem?: PlanProblem | null;
  disabled?: boolean;
  /** Decorates the Start label (e.g. "Saved"). */
  saved?: (label: string) => ReactNode;
}) {
  const choice = RUNTIME_CHOICES.find((c) => c.name === form.runtime);
  const error = (field: PlanProblem["field"]) =>
    problem?.field === field ? problem.text : undefined;
  const isStatic = form.runsAs === "static";
  const label = (text: string) => (saved ? saved(text) : text);

  return (
    <div className="flex flex-col gap-5">
      <Field
        data-setting="runs-as"
        label="What it is"
        description={
          isStatic
            ? "A site that's only files (HTML, CSS, scripts), served by the engine."
            : "A program the engine starts and keeps running."
        }
      >
        <div>
          <SegmentedControl
            aria-label="What it is"
            value={form.runsAs}
            onValueChange={(runsAs) => !disabled && onChange({ runsAs })}
            options={[
              { value: "program", label: "A program" },
              { value: "static", label: "Static files" },
            ]}
          />
        </div>
      </Field>

      <div className={PAIR}>
        <Field
          data-setting="language-runtime"
          label="Needs"
          description={
            choice
              ? `The engine installs ${choice.label} for this app and puts it on PATH.`
              : "Nothing to install: the commands use what's on this computer, or files in the app's folder."
          }
        >
          <Select
            aria-label="Needs"
            value={form.runtime}
            disabled={disabled}
            onValueChange={(runtime) => {
              const next = RUNTIME_CHOICES.find((c) => c.name === runtime);
              onChange({ runtime, version: next?.defaultVersion ?? "" });
            }}
            options={RUNTIME_OPTIONS}
          />
        </Field>
        {choice && (
          <Field
            data-setting="runtime-version"
            label="Version"
            description={choice.versionHint}
            error={error("version")}
          >
            <Input
              data-problem-field={problem?.field === "version" || undefined}
              className="font-mono"
              value={form.version}
              disabled={disabled}
              placeholder={choice.defaultVersion}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => onChange({ version: e.target.value })}
            />
          </Field>
        )}
      </div>

      <StepRows
        name="install"
        label="Install"
        empty="Nothing to install first."
        rows={form.install}
        disabled={disabled}
        onChange={(install) => onChange({ install })}
      />
      <StepRows
        name="build"
        label="Build"
        empty="No build steps."
        rows={form.build}
        disabled={disabled}
        onChange={(build) => onChange({ build })}
      />

      {isStatic ? (
        <Field
          data-setting="static-output"
          label={label("Static files folder")}
          description="The folder with the site's files after the build, relative to the working folder. Use . for the folder itself."
          error={error("static")}
        >
          <Input
            data-problem-field={problem?.field === "static" || undefined}
            className="font-mono"
            value={form.staticOutput}
            disabled={disabled}
            placeholder="dist"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onChange({ staticOutput: e.target.value })}
          />
        </Field>
      ) : (
        <>
          <Field
            data-setting="start"
            label={label("Start")}
            description="The command that runs your app. Pipes, && and > run through a shell."
            error={error("start")}
          >
            <Input
              data-problem-field={problem?.field === "start" || undefined}
              className="font-mono"
              value={form.start}
              disabled={disabled}
              placeholder={choice?.startExample ?? "./start.sh"}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => onChange({ start: e.target.value })}
            />
          </Field>
          <div className={PAIR}>
            <Field
              data-setting="listens"
              label="Answers on"
              description={LISTENS_HINT[form.listens]}
            >
              <Select<Listens>
                aria-label="Answers on"
                value={form.listens}
                disabled={disabled}
                onValueChange={(listens) => onChange({ listens })}
                options={LISTENS_OPTIONS}
              />
            </Field>
            {form.listens !== "none" && (
              <Field
                data-setting="start-timeout"
                label="Time to start"
                description="Seconds until it must answer."
                error={error("timeout")}
              >
                <Input
                  data-problem-field={problem?.field === "timeout" || undefined}
                  inputMode="numeric"
                  className="font-mono tabular-nums"
                  value={form.startTimeout}
                  disabled={disabled}
                  placeholder={String(DEFAULT_START_TIMEOUT_SECONDS)}
                  autoComplete="off"
                  onChange={(e) => onChange({ startTimeout: e.target.value })}
                />
              </Field>
            )}
          </div>
        </>
      )}

      <Field
        data-setting="workdir"
        label="Working folder"
        description="Where the commands run, relative to the app's folder."
        error={error("workdir")}
      >
        <Input
          data-problem-field={problem?.field === "workdir" || undefined}
          className="font-mono"
          value={form.workdir}
          disabled={disabled}
          placeholder="."
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => onChange({ workdir: e.target.value })}
        />
      </Field>
    </div>
  );
}

function StepRows({
  name,
  label,
  empty,
  rows,
  disabled,
  onChange,
}: {
  name: string;
  label: string;
  empty: string;
  rows: StepRow[];
  disabled: boolean;
  onChange(rows: StepRow[]): void;
}) {
  return (
    <fieldset data-setting={name} className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium text-foreground">{label}</legend>
      {rows.length === 0 && <p className="text-xs text-muted-foreground">{empty}</p>}
      {rows.map((row, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            aria-label={`${label} step ${i + 1}`}
            className="font-mono"
            value={row.line}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) =>
              onChange(rows.map((r, j) => (j === i ? { ...r, line: e.target.value } : r)))
            }
          />
          {!disabled && (
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label={`Remove ${label.toLowerCase()} step ${i + 1}`}
              onClick={() => onChange(rows.filter((_, j) => j !== i))}
            >
              <XIcon />
            </Button>
          )}
        </div>
      ))}
      {!disabled && (
        <div>
          <Button variant="ghost" size="sm" onClick={() => onChange([...rows, { line: "" }])}>
            <PlusIcon />
            Add a step
          </Button>
        </div>
      )}
    </fieldset>
  );
}
