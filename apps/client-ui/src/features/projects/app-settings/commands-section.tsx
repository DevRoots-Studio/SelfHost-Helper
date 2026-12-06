import type { Plan, Service } from "@selfhost/contracts";
import { useEffect, useRef, useState } from "react";
import { Alert, Button, SettingsSection, SwapLabel } from "../../../components/ui";
import { daemon } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useAction } from "../../../lib/state/use-action";
import { useMe } from "../../workspace/use-me";
import { projectsAtom } from "../atoms";
import {
  decisionsOf,
  planFormOf,
  planFromForm,
  sameForm,
  type PlanForm,
  type PlanProblem,
} from "../plan-form/plan-form";
import { PlanFormFields } from "../plan-form/plan-form-fields";
import { holdUnsaved } from "./app-settings-state";
import { RestartNotice } from "./restart-notice";
import { Titled, useSavedNote } from "./saved-note";

/**
 * How the app is installed, built and started, what it needs and how it answers: settings that
 * are only valid together, so one form with one Save (W3). Unsaved edits are held (W1); someone
 * else's save never replaces them (W2); what's missing is said on Save (I2).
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
  const [form, setForm] = useState<PlanForm | null>(() => (plan ? planFormOf(plan) : null));
  const [base, setBase] = useState(plan ? decisionsOf(plan) : "");
  const [done, setDone] = useState(false);
  const [theirs, setTheirs] = useState(false);
  const [problem, setProblem] = useState<PlanProblem | null>(null);
  const ours = useRef(false);
  const ref = useRef<HTMLDivElement>(null);
  const dirty = !!plan && !!form && !sameForm(form, planFormOf(plan));

  // A new saved copy: ours (just saved) or nobody's edits in the way → take it quietly.
  const key = plan ? decisionsOf(plan) : "";
  if (plan && key !== base) {
    setBase(key);
    if (ours.current || !dirty) {
      ours.current = false;
      setForm(planFormOf(plan));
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

  const submit = async (): Promise<boolean> => {
    if (!plan || !form) return false;
    const result = planFromForm(form, plan);
    if ("problem" in result) {
      setProblem(result.problem);
      // After the error renders, so the field to fix gets focus.
      requestAnimationFrame(() =>
        ref.current?.querySelector<HTMLInputElement>("input[data-problem-field]")?.focus(),
      );
      return false;
    }
    setProblem(null);
    return (await save.run(result.plan)) === true;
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

  const change = (patch: Partial<PlanForm>) => {
    setDone(false);
    setProblem(null);
    setForm({ ...form, ...patch });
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
                    setForm(planFormOf(plan));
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
        <PlanFormFields
          form={form}
          onChange={change}
          problem={problem}
          disabled={!editable}
          saved={(text) => <Titled saved={saved.is("commands")}>{text}</Titled>}
        />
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
              <SwapLabel
                show={save.pending ? "Saving…" : "Save commands"}
                all={["Save commands", "Saving…"]}
              />
            </Button>
          </div>
        )}
      </div>
    </SettingsSection>
  );
}
