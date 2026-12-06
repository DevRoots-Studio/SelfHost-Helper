import {
  PlanSchema,
  RUNTIME_CHOICES,
  RelativePathSchema,
  type Plan,
  type PlanPort,
  type Step,
} from "@selfhost/contracts";
import { fromLine, toLine } from "../app-settings/command-line";

/** How the app answers: a web port, another kind of port (games, databases), or none. */
export type Listens = "http" | "tcp" | "none";

/** A step being edited: its line, and the step it came from (to keep its folder). */
export interface StepRow {
  line: string;
  previous?: Step;
}

/**
 * Everything about how an app is installed, built and run, as a person edits it: for an app
 * nothing recognised (a game server, a script, a binary) or one whose found plan they change.
 */
export interface PlanForm {
  runsAs: "program" | "static";
  /** A runtime's name from RUNTIME_CHOICES, or "none" for what's on this computer's PATH. */
  runtime: string;
  version: string;
  install: StepRow[];
  build: StepRow[];
  start: string;
  workdir: string;
  staticOutput: string;
  listens: Listens;
  /** Seconds, as typed; empty for the default. */
  startTimeout: string;
}

export type PlanField = "start" | "static" | "version" | "timeout" | "workdir";
export interface PlanProblem {
  field: PlanField;
  text: string;
}

export const DEFAULT_START_TIMEOUT_SECONDS = 60;

const rowsOf = (steps: readonly Step[]): StepRow[] =>
  steps.map((step) => ({ line: toLine(step), previous: step }));

const stepsOf = (rows: readonly StepRow[]): Step[] =>
  rows.flatMap((r) => fromLine(r.line, r.previous) ?? []);

const listensOf = (ports: readonly PlanPort[]): Listens => ports[0]?.protocol ?? "none";

/** The form for a plan; a blank one (a program on a web port) without. */
export function planFormOf(plan?: Plan | null): PlanForm {
  if (!plan) {
    return {
      runsAs: "program",
      runtime: "none",
      version: "",
      install: [],
      build: [],
      start: "",
      workdir: ".",
      staticOutput: "",
      listens: "http",
      startTimeout: "",
    };
  }
  return {
    runsAs: plan.start || plan.staticOutput === undefined ? "program" : "static",
    runtime: plan.runtime?.name ?? "none",
    version: plan.runtime?.version ?? "",
    install: rowsOf(plan.install),
    build: rowsOf(plan.build),
    start: plan.start ? toLine(plan.start) : "",
    workdir: plan.workdir,
    staticOutput: plan.staticOutput ?? "",
    listens: listensOf(plan.ports),
    startTimeout: plan.startTimeoutSeconds ? String(plan.startTimeoutSeconds) : "",
  };
}

/** The parts of a plan a person decides; equal when nothing they can change differs. */
export function decisionsOf(plan: Plan): string {
  return JSON.stringify([
    plan.install,
    plan.build,
    plan.start ?? null,
    plan.workdir,
    plan.staticOutput ?? null,
    plan.runtime ? [plan.runtime.name, plan.runtime.version] : null,
    plan.ports.map((p) => p.protocol),
    plan.startTimeoutSeconds ?? null,
  ]);
}

export const sameForm = (a: PlanForm, b: PlanForm) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The plan a filled-in form describes, on top of `base` (the plan it was opened from, if any):
 * what the form doesn't show (settings, notes, a health check) is kept while it still fits. An
 * edited plan is "custom": detection no longer describes it.
 */
export function planFromForm(
  form: PlanForm,
  base?: Plan | null,
): { plan: Plan } | { problem: PlanProblem } {
  const isStatic = form.runsAs === "static";
  if (isStatic && !form.staticOutput.trim()) {
    return { problem: { field: "static", text: "Enter the folder your site's files are in." } };
  }
  if (!isStatic && !form.start.trim()) {
    return { problem: { field: "start", text: "Enter the command that starts your app." } };
  }

  let runtime: Plan["runtime"];
  if (form.runtime !== "none") {
    const version = form.version.trim();
    if (!version) {
      return { problem: { field: "version", text: "Enter a version, or pick “None”." } };
    }
    const choice = RUNTIME_CHOICES.find((c) => c.name === form.runtime);
    runtime =
      base?.runtime?.name === form.runtime && base.runtime.version === version
        ? base.runtime
        : {
            name: form.runtime,
            version,
            source: "managed",
            // Left at the default: any version the engine supports will do.
            ...(choice?.defaultVersion === version && { flexible: true }),
          };
  }

  let startTimeoutSeconds: number | undefined;
  const timeout = form.startTimeout.trim();
  if (!isStatic && form.listens !== "none" && timeout) {
    const seconds = Number(timeout);
    if (!/^\d+$/.test(timeout) || seconds < 10 || seconds > 1800) {
      return { problem: { field: "timeout", text: "Enter between 10 and 1800 seconds." } };
    }
    if (seconds !== DEFAULT_START_TIMEOUT_SECONDS) startTimeoutSeconds = seconds;
  }

  const workdir = form.workdir.trim() || ".";
  if (!RelativePathSchema.safeParse(workdir).success) {
    return { problem: { field: "workdir", text: "Use a folder inside the app's folder." } };
  }

  const listens: Listens = isStatic ? "none" : form.listens;
  const sameShape = !!base && listensOf(base.ports) === listens && !!base.start === !isStatic;
  const ports: PlanPort[] =
    sameShape || (isStatic && base?.staticOutput !== undefined)
      ? (base?.ports ?? [])
      : listens === "none"
        ? []
        : [{ name: listens === "http" ? "web" : "main", protocol: listens }];

  const next: Plan = {
    detector: "custom",
    confidence: base?.confidence ?? 1,
    ...(runtime && { runtime }),
    // A package manager belongs to its runtime.
    ...(base?.packageManager &&
      base.runtime?.name === runtime?.name && { packageManager: base.packageManager }),
    install: stepsOf(form.install),
    build: stepsOf(form.build),
    ...(isStatic
      ? { staticOutput: form.staticOutput.trim() }
      : { start: fromLine(form.start, base?.start)! }),
    workdir,
    ports,
    env: base?.env ?? [],
    // A health check names ports; it only still fits when they didn't change.
    ...(base?.healthCheck && sameShape && { healthCheck: base.healthCheck }),
    notes: base?.notes ?? [],
    ...(startTimeoutSeconds && { startTimeoutSeconds }),
  };
  if (base && decisionsOf(next) === decisionsOf(base)) next.detector = base.detector;

  const checked = PlanSchema.safeParse(next);
  if (!checked.success) {
    const issue = checked.error.issues[0];
    return {
      problem: {
        field: issue?.path[0] === "workdir" ? "workdir" : isStatic ? "static" : "start",
        text: issue?.message ?? "Check these commands.",
      },
    };
  }
  return { plan: checked.data };
}
