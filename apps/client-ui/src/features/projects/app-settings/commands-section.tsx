import type { Plan, Service, Step } from "@selfhost/contracts";
import { PlusIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, Field, Input, SettingsSection } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { projectsAtom } from "../atoms";
import { holdUnsaved } from "./app-settings-state";
import { fromLine, toLine } from "./command-line";
import { RestartNotice } from "./restart-notice";
import { Titled, useSavedNote } from "./saved-note";

/** A step being edited: its line, and the step it came from (to keep its folder). */
interface StepRow {
  line: string;
  previous?: Step;
}

interface Form {
  install: StepRow[];
  build: StepRow[];
  start: string;
  workdir: string;
  staticOutput: string;
}

const rowsOf = (steps: readonly Step[]): StepRow[] =>
  steps.map((step) => ({ line: toLine(step), previous: step }));

const formOf = (plan: Plan): Form => ({
  install: rowsOf(plan.install),
  build: rowsOf(plan.build),
  start: plan.start ? toLine(plan.start) : "",
  workdir: plan.workdir,
  staticOutput: plan.staticOutput ?? "",
});

/** The parts of a plan that are code (what needs the "Edit commands" permission). */
const commandsOf = (plan: Plan) =>
  JSON.stringify([plan.install, plan.build, plan.start ?? null, plan.workdir, plan.staticOutput]);

const stepsOf = (rows: readonly StepRow[]): Step[] =>
  rows.flatMap((r) => fromLine(r.line, r.previous) ?? []);

const sameForm = (a: Form, b: Form) => JSON.stringify(a) === JSON.stringify(b);

/**
 * How the app is installed, built and started: commands that are only valid together, so one
 * form with one Save (W3). Unsaved edits are held (W1); someone else's save never replaces them
 * (W2); what's missing is said on Save (I2).
 */
export function CommandsSection({
  connectionId,
  service,
}: {
  connectionId: string;
  service: Service;
}) {
  const plan = service.plan;
  const { can } = useMe(connectionId);
  const editable = can("SERVICE_EDIT_COMMANDS");
  const saved = useSavedNote();
  const [form, setForm] = useState<Form | null>(() => (plan ? formOf(plan) : null));
  const [base, setBase] = useState(plan ? commandsOf(plan) : "");
  const [done, setDone] = useState(false);
  const [theirs, setTheirs] = useState(false);
  const [problem, setProblem] = useState<{ field: "start" | "static"; text: string } | null>(null);
  const ours = useRef(false);
  const ref = useRef<HTMLDivElement>(null);
  const dirty = !!plan && !!form && !sameForm(form, formOf(plan));

  // A new saved copy: ours (just saved) or nobody's edits in the way → take it quietly.
  const key = plan ? commandsOf(plan) : "";
  if (plan && key !== base) {
    setBase(key);
    if (ours.current || !dirty) {
      ours.current = false;
      setForm(formOf(plan));
    } else {
      setTheirs(true);
    }
  }

  const save = useAction(async (next: Plan) => {
    ours.current = true;
    await (await daemon(connectionId)).services.update({ id: service.id, plan: next });
    refresh(projectsAtom(connectionId));
    setTheirs(false);
    setDone(true);
    saved.show("commands");
    return true;
  });

  const isStatic = !!plan && !plan.start;
  const submit = async (): Promise<boolean> => {
    if (!plan || !form) return false;
    const missing = isStatic ? !form.staticOutput.trim() : !form.start.trim();
    if (missing) {
      setProblem(
        isStatic
          ? { field: "static", text: "Enter the folder your built site is in." }
          : { field: "start", text: "Enter the command that starts your app." },
      );
      ref.current?.querySelector<HTMLInputElement>("input[data-problem-field]")?.focus();
      return false;
    }
    setProblem(null);
    const { start: _start, staticOutput: _static, ...rest } = plan;
    const next: Plan = {
      ...rest,
      install: stepsOf(form.install),
      build: stepsOf(form.build),
      workdir: form.workdir.trim() || ".",
      ...(isStatic
        ? { staticOutput: form.staticOutput.trim() }
        : { start: fromLine(form.start, plan.start)! }),
    };
    if (commandsOf(next) === commandsOf(plan)) next.detector = plan.detector;
    else next.detector = "custom";
    return (await save.run(next)) === true;
  };
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    holdUnsaved(dirty ? { name: "commands", save: () => submitRef.current() } : null);
  }, [dirty]);
  useEffect(() => () => holdUnsaved(null), []);

  if (!plan || !form) {
    return (
      <SettingsSection>
        <p className="px-4 py-3 text-sm text-muted-foreground">
          This app has no saved commands to edit.
        </p>
      </SettingsSection>
    );
  }

  const change = (patch: Partial<Form>) => {
    setDone(false);
    setProblem(null);
    setForm({ ...form, ...patch });
  };
  const steps = (name: "install" | "build", label: string) => {
    const rows = form[name];
    const set = (next: StepRow[]) => change({ [name]: next });
    return (
      <fieldset data-setting={name} className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium text-foreground">{label}</legend>
        {rows.length === 0 && (
          <p className="text-xs text-muted-foreground">No {label.toLowerCase()} steps.</p>
        )}
        {rows.map((row, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input
              aria-label={`${label} step ${i + 1}`}
              className="font-mono"
              value={row.line}
              disabled={!editable}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) =>
                set(rows.map((r, j) => (j === i ? { ...r, line: e.target.value } : r)))
              }
            />
            {editable && (
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={`Remove step ${i + 1}`}
                onClick={() => set(rows.filter((_, j) => j !== i))}
              >
                <XIcon />
              </Button>
            )}
          </div>
        ))}
        {editable && (
          <div>
            <Button variant="ghost" size="sm" onClick={() => set([...rows, { line: "" }])}>
              <PlusIcon />
              Add a step
            </Button>
          </div>
        )}
      </fieldset>
    );
  };

  return (
    <SettingsSection>
      <div ref={ref} className="flex flex-col gap-5 py-3.5">
        {/* What detection found; once the commands are hand-written, it no longer describes them. */}
        {plan.detector !== "custom" && plan.notes.length > 0 && (
          <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
            {plan.notes.map((note, i) => (
              <li key={i}>{note}</li>
            ))}
          </ul>
        )}
        {!editable && <Alert>You need the “Edit commands” permission to change these.</Alert>}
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
                    setForm(formOf(plan));
                    setTheirs(false);
                  }}
                >
                  Load theirs
                </Button>
              </div>
            }
          >
            Someone else saved these commands. Saving yours replaces theirs.
          </Alert>
        )}
        {steps("install", "Install")}
        {steps("build", "Build")}
        {isStatic ? (
          <Field
            data-setting="static-output"
            label={<Titled saved={saved.is("commands")}>Static files folder</Titled>}
            description="The folder with your built site, relative to the working folder."
            error={problem?.field === "static" ? problem.text : undefined}
          >
            <Input
              data-problem-field
              className="font-mono"
              value={form.staticOutput}
              disabled={!editable}
              placeholder="dist"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => change({ staticOutput: e.target.value })}
            />
          </Field>
        ) : (
          <Field
            data-setting="start"
            label={<Titled saved={saved.is("commands")}>Start</Titled>}
            description="Runs your app. It should listen on the PORT setting."
            error={problem?.field === "start" ? problem.text : undefined}
          >
            <Input
              data-problem-field
              className="font-mono"
              value={form.start}
              disabled={!editable}
              placeholder="npm start"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => change({ start: e.target.value })}
            />
          </Field>
        )}
        <Field
          data-setting="workdir"
          label="Working folder"
          description="Where the commands run, relative to the app's folder."
        >
          <Input
            className="font-mono"
            value={form.workdir}
            disabled={!editable}
            placeholder="."
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => change({ workdir: e.target.value })}
          />
        </Field>
        {save.error && <Alert tone="error">{save.error}</Alert>}
        {done && !save.pending && (
          <RestartNotice
            connectionId={connectionId}
            service={service}
            message={{
              running: "Saved. Restart the app to use the new commands.",
              stopped: "Saved. The app uses the new commands the next time it starts.",
            }}
            onRestart={() => setDone(false)}
          />
        )}
        {editable && (
          <div className="flex justify-end">
            <Button size="sm" onClick={() => void submit()} disabled={save.pending}>
              {save.pending ? "Saving…" : "Save commands"}
            </Button>
          </div>
        )}
      </div>
    </SettingsSection>
  );
}
