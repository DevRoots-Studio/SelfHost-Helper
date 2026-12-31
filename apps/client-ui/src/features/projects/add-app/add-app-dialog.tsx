import { useAtomValue } from "@effect/atom-react";
import {
  DATABASE_ENGINES,
  type DatabaseEngine,
  type DetectionResult,
  type Plan,
  type Project,
} from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  DatabaseIcon,
  FolderOpenIcon,
  GitBranchIcon,
  PencilIcon,
  Loader2Icon,
  RocketIcon,
  TerminalIcon,
  XCircleIcon,
} from "lucide-react";
import {
  Suspense,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Alert,
  Button,
  ColorPicker,
  Field,
  IconPicker,
  Input,
  Modal,
  ModalClose,
  ModalTitle,
  ScreenBar,
  SegmentedControl,
  SwapLabel,
} from "../../../components/ui";
import { daemon, useConnection } from "../../../lib/broker/atoms";
import { cn } from "../../../lib/cn";
import { isMobileApp, usePhone } from "../../../lib/device/phone";
import { colorValue } from "../../../lib/palette";
import { refresh } from "../../../lib/state/registry";
import { useRemote } from "../../../lib/state/remote";
import { useAction } from "../../../lib/state/use-action";
import { APP_ICONS, AppIcon } from "../app-icon";
import { useAppUrl } from "../app-url";
import { isDeploying, projectAtom, projectsAtom } from "../atoms";
import { planFormOf, planFromForm, type PlanForm, type PlanProblem } from "../plan-form/plan-form";
import { PlanFormFields } from "../plan-form/plan-form-fields";
import { deploymentLabel } from "../status";
import { addAppOpenAtom, closeAddApp } from "./add-app-state";
import { SettingsFields, initialSettings, toEnvInput, type SettingValues } from "./settings-fields";

const STEPS = [
  { id: "folder", title: "Choose a folder", hint: "Where your app lives" },
  { id: "review", title: "Check what we found", hint: "How it will run" },
  { id: "personalize", title: "Make it yours", hint: "Name, look and settings" },
  { id: "launch", title: "Launch", hint: "Install and start" },
] as const;

type Step = (typeof STEPS)[number]["id"];

interface Draft {
  path: string;
  result: DetectionResult;
  name: string;
  color: string | null;
  icon: string | null;
  settings: SettingValues;
}

/** Add an app as a guided, multi-step pop-up (09-detection-pipeline, 15-onboarding-ux). */
export function AddAppDialog({ connectionId }: { connectionId: string }) {
  const open = useAtomValue(addAppOpenAtom);
  const phone = usePhone();
  /** Goes a step back; false when there's none. */
  const stepBack = useRef<() => boolean>(() => false);
  return (
    <Modal
      open={open}
      // On a phone, back is one step back, and out from the first.
      onOpenChange={(next) => {
        if (!next && !(phone && stepBack.current())) closeAddApp();
      }}
      label="Add an app"
      className="h-[min(38rem,calc(100vh-5rem))] max-w-4xl"
    >
      {/* Remount on every open so each run starts fresh. */}
      {open && <Wizard connectionId={connectionId} phone={phone} stepBack={stepBack} />}
    </Modal>
  );
}

function Wizard({
  connectionId,
  phone,
  stepBack,
}: {
  connectionId: string;
  phone: boolean;
  stepBack: RefObject<() => boolean>;
}) {
  const [step, setStepNow] = useState<Step>("folder");
  // Which way the last move went (none yet: the dialog's own entrance is enough).
  const [direction, setDirection] = useState<1 | -1 | 0>(0);
  const setStep = (next: Step) => {
    const from = STEPS.findIndex((s) => s.id === step);
    setDirection(STEPS.findIndex((s) => s.id === next) >= from ? 1 : -1);
    setStepNow(next);
  };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [launched, setLaunched] = useState(false);
  const index = STEPS.findIndex((s) => s.id === step);
  // Once it's created there's nothing to go back to: it's an app now.
  const previous = step === "launch" ? undefined : STEPS[index - 1]?.id;
  useEffect(() => {
    stepBack.current = () => {
      if (previous) setStep(previous);
      return previous !== undefined;
    };
  });

  return (
    <div className="flex min-h-0 flex-1 phone:flex-col">
      {phone && (
        <>
          <ScreenBar
            title={<ModalTitle>Add an app</ModalTitle>}
            subtitle={`Step ${index + 1} of ${STEPS.length}: ${STEPS[index]!.title.toLowerCase()}`}
            backLabel={previous ? "Previous step" : "Close"}
            onBack={() => (previous ? setStep(previous) : closeAddApp())}
          />
          <div aria-hidden="true" className="flex shrink-0 gap-1.5 px-4 pt-1 pb-5">
            {STEPS.map((s, i) => (
              <span
                key={s.id}
                className={cn(
                  "h-1 flex-1 rounded-full transition-colors duration-200",
                  i < index || launched
                    ? "bg-primary"
                    : i === index
                      ? "bg-primary/60"
                      : "bg-border",
                )}
              />
            ))}
          </div>
        </>
      )}
      <aside
        className={cn(
          "flex w-64 shrink-0 flex-col gap-6 border-r border-border bg-sidebar px-5 py-6",
          phone && "hidden",
        )}
      >
        <div className="flex flex-col gap-1">
          {!phone && (
            <ModalTitle className="text-base font-semibold tracking-tight">Add an app</ModalTitle>
          )}
          <p className="text-xs text-muted-foreground">Nothing runs until you launch it.</p>
        </div>
        <ol className="relative flex flex-col gap-1">
          {STEPS.map((s, i) => {
            const done = i < index || (s.id === "launch" && launched);
            const current = i === index;
            return (
              <li key={s.id} className="relative flex gap-3 pb-5 last:pb-0">
                {i < STEPS.length - 1 && (
                  <span
                    aria-hidden
                    className={cn(
                      "absolute top-7 bottom-0 left-3.25 w-px transition-colors duration-200",
                      i < index ? "bg-primary/50" : "bg-border",
                    )}
                  />
                )}
                <span
                  className={cn(
                    "relative z-10 flex size-6.5 shrink-0 items-center justify-center rounded-full border text-xs font-semibold transition-colors",
                    done && "border-primary bg-primary text-primary-foreground",
                    current && !done && "border-primary text-primary ring-4 ring-primary/12",
                    !done && !current && "border-border text-muted-foreground",
                  )}
                >
                  {done ? (
                    <CheckIcon className="size-3.5 transition-[scale,opacity] duration-200 ease-out starting:scale-90 starting:opacity-0" />
                  ) : (
                    i + 1
                  )}
                </span>
                <span className="flex flex-col pt-0.5">
                  <span
                    className={cn(
                      "text-sm font-medium",
                      !current && !done && "text-muted-foreground",
                    )}
                  >
                    {s.title}
                  </span>
                  <span className="text-xs text-muted-foreground">{s.hint}</span>
                </span>
              </li>
            );
          })}
        </ol>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex justify-end px-4 pt-3 phone:hidden">
          <ModalClose />
        </div>
        {/* Remounted per step: forward comes in from the right, Back from the left. */}
        <div
          key={step}
          className={cn(
            "flex min-h-0 flex-1 flex-col",
            direction !== 0 && "animate-step-in motion-reduce:[--step-from:0px]",
          )}
          style={{ "--step-from": direction < 0 ? "-12px" : "12px" } as CSSProperties}
        >
          {step === "folder" && (
            <FolderStep
              connectionId={connectionId}
              onCreated={(id) => {
                setProjectId(id);
                setStep("launch");
              }}
              onFound={(path, result) => {
                setDraft({
                  path,
                  result,
                  name: result.suggestedName,
                  color: null,
                  icon: null,
                  settings: initialSettings(result.plan?.env ?? []),
                });
                setStep("review");
              }}
            />
          )}
          {step === "review" && draft && (
            <ReviewStep
              draft={draft}
              onBack={() => setStep("folder")}
              onNext={(plan) => {
                // A plan written or changed here replaces what detection found.
                if (plan !== draft.result.plan) {
                  setDraft({
                    ...draft,
                    result: { ...draft.result, plan },
                    settings: initialSettings(plan.env),
                  });
                }
                setStep("personalize");
              }}
            />
          )}
          {step === "personalize" && draft && (
            <PersonalizeStep
              connectionId={connectionId}
              draft={draft}
              onChange={setDraft}
              onBack={() => setStep("review")}
              onCreated={(id) => {
                setProjectId(id);
                setStep("launch");
              }}
            />
          )}
          {step === "launch" && projectId && (
            <Suspense
              fallback={
                <Centered>
                  <Loader2Icon className="size-6 animate-spin text-muted-foreground" />
                </Centered>
              }
            >
              <LaunchStep
                connectionId={connectionId}
                projectId={projectId}
                onRunning={setLaunched}
              />
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
}

function StepBody({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-10 pb-6 phone:px-4">
        <div className="mx-auto flex max-w-xl flex-col gap-6">
          <div className="flex flex-col gap-1.5">
            <h2 className="font-heading text-3xl leading-tight tracking-tight">{title}</h2>
            <p className="text-sm text-muted-foreground">{description}</p>
          </div>
          {children}
        </div>
      </div>
      {footer && (
        <div className="flex items-center justify-between gap-2 border-t border-border px-6 py-3.5 phone:flex-wrap phone:px-4 phone:pb-[calc(0.875rem+var(--safe-bottom))] phone:*:grow">
          {footer}
        </div>
      )}
    </>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex flex-1 items-center justify-center">{children}</div>;
}

function FolderStep({
  connectionId,
  onFound,
  onCreated,
}: {
  connectionId: string;
  onFound(path: string, result: DetectionResult): void;
  /** A database was added: straight to launching it. */
  onCreated(projectId: string): void;
}) {
  const [path, setPath] = useState("");
  const isLocal = useConnection(connectionId)?.kind === "local" && !!window.selfhost;
  const detect = useAction(async (folder: string) => {
    const result = await (await daemon(connectionId)).projects.detect({ path: folder });
    onFound(folder, result);
  });
  const choose = async () => {
    const picked = await window.selfhost?.pickFolder();
    if (picked) {
      setPath(picked);
      void detect.run(picked);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (path.trim()) void detect.run(path.trim());
  };

  const [source, setSource] = useState<"folder" | "git" | "database">("folder");
  const switcher = (
    <SegmentedControl<"folder" | "git" | "database">
      aria-label="Where the app comes from"
      value={source}
      onValueChange={setSource}
      options={[
        { value: "folder", label: "A folder", icon: <FolderOpenIcon /> },
        { value: "git", label: "From Git", icon: <GitBranchIcon /> },
        { value: "database", label: "A database", icon: <DatabaseIcon /> },
      ]}
    />
  );
  if (source === "database") {
    return (
      <DatabaseSource connectionId={connectionId} onCreated={onCreated}>
        {switcher}
      </DatabaseSource>
    );
  }
  if (source === "git") {
    return (
      <CloneSource connectionId={connectionId} isLocal={isLocal} onFound={onFound}>
        {switcher}
      </CloneSource>
    );
  }

  return (
    <StepBody
      title="Where's your app?"
      description="Pick the folder with your website or app. We'll look at it and work out how to run it."
    >
      <div>{switcher}</div>
      {isLocal && (
        <button
          type="button"
          onClick={() => void choose()}
          disabled={detect.pending}
          className="group flex flex-col items-center gap-3 rounded-2xl border border-dashed border-input px-6 py-10 text-center outline-none transition-colors hover:border-primary/60 hover:bg-primary/4 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          {detect.pending ? (
            <Loader2Icon className="size-7 animate-spin text-primary" />
          ) : (
            <FolderOpenIcon className="size-7 text-primary transition-transform group-hover:-translate-y-0.5" />
          )}
          <span className="flex flex-col gap-1">
            <span className="text-sm font-medium">
              <SwapLabel
                show={detect.pending ? "Looking at your folder…" : "Choose a folder"}
                all={["Choose a folder", "Looking at your folder…"]}
              />
            </span>
            <span className="text-xs text-muted-foreground">
              Node.js, Python, Go, Java, .NET, Ruby, PHP and Rust apps, and plain websites (HTML
              files), work today
            </span>
          </span>
        </button>
      )}
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <Field label={isLocal ? "Or type its path" : "Folder on the server"}>
          <div className="flex gap-2">
            <Input
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder={isLocal ? "C:\\Users\\you\\my-app" : "/home/you/my-app"}
              className="flex-1 font-mono"
            />
            <Button type="submit" variant="outline" disabled={!path.trim() || detect.pending}>
              Look
            </Button>
          </div>
        </Field>
        {detect.error && <Alert tone="error">{detect.error}</Alert>}
      </form>
    </StepBody>
  );
}

/** The repository's name from its address: `https://github.com/you/shop.git` → `shop`. */
export function repoName(url: string): string {
  const last =
    url
      .trim()
      .replace(/[/\\]+$/, "")
      .split(/[/:\\]/)
      .pop() ?? "";
  return last.replace(/\.git$/i, "") || "app";
}

/** Clone a repository into a new folder on the engine's computer, then look at it. */
function CloneSource({
  connectionId,
  isLocal,
  onFound,
  children,
}: {
  connectionId: string;
  isLocal: boolean;
  onFound(path: string, result: DetectionResult): void;
  children: ReactNode;
}) {
  const [url, setUrl] = useState("");
  const [parent, setParent] = useState("");
  const separator = parent.includes("\\") ? "\\" : "/";
  const target =
    parent.trim() && url.trim()
      ? `${parent.trim().replace(/[/\\]+$/, "")}${separator}${repoName(url)}`
      : "";
  const clone = useAction(async () => {
    const api = await daemon(connectionId);
    const { path } = await api.git.clone({ url: url.trim(), path: target });
    onFound(path, await api.projects.detect({ path }));
  });
  const choose = async () => {
    const picked = await window.selfhost?.pickFolder();
    if (picked) setParent(picked);
  };

  return (
    <StepBody
      title="Where's your app?"
      description="Paste a repository's address. It's copied to the engine's computer, then we work out how to run it."
    >
      <div>{children}</div>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (target) void clone.run();
        }}
      >
        <Field label="Repository address">
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://github.com/you/my-app.git"
            className="font-mono"
            autoFocus
          />
        </Field>
        <Field
          label="Put it in"
          description={
            target ? (
              <span>
                Into <span className="font-mono">{target}</span>
              </span>
            ) : (
              "A new folder named after the repository is made here."
            )
          }
        >
          <div className="flex gap-2">
            <Input
              value={parent}
              onChange={(e) => setParent(e.target.value)}
              placeholder={isLocal ? "C:\\Users\\you\\projects" : "/home/you/projects"}
              className="flex-1 font-mono"
            />
            {isLocal && (
              <Button type="button" variant="outline" onClick={() => void choose()}>
                Choose…
              </Button>
            )}
          </div>
        </Field>
        <div>
          <Button type="submit" disabled={!target || clone.pending}>
            {clone.pending ? <Loader2Icon className="animate-spin" /> : <GitBranchIcon />}
            <SwapLabel
              show={clone.pending ? "Cloning…" : "Clone and look"}
              all={["Clone and look", "Cloning…"]}
            />
          </Button>
        </div>
        {clone.error && <Alert tone="error">{clone.error}</Alert>}
        <p className="text-xs text-muted-foreground">
          Private repositories use the sign-in already set up on the engine's computer (for GitHub,
          gh auth login), or an SSH key.
        </p>
      </form>
    </StepBody>
  );
}

function ReviewStep({
  draft,
  onBack,
  onNext,
}: {
  draft: Draft;
  onBack(): void;
  onNext(plan: Plan): void;
}) {
  const { result } = draft;
  const plan = result.plan;
  // Nothing found: written up by hand straight away. Found: by hand once they choose to.
  const [editing, setEditing] = useState(!plan);
  // On a phone the arrow at the top of the screen already goes back a step.
  const back = (
    <Button variant="ghost" className="phone:hidden" onClick={onBack}>
      <ArrowLeftIcon />
      Back
    </Button>
  );

  if (editing || !plan) {
    return (
      <WriteUpStep
        draft={draft}
        back={
          plan ? (
            <Button variant="ghost" onClick={() => setEditing(false)}>
              <ArrowLeftIcon />
              What we found
            </Button>
          ) : (
            back
          )
        }
        onNext={onNext}
      />
    );
  }

  const custom = plan.detector === "custom";
  const steps = [
    ...plan.install.map((s) => ["Install", s] as const),
    ...plan.build.map((s) => ["Build", s] as const),
    ...(plan.start ? [["Start", plan.start] as const] : []),
  ];
  return (
    <StepBody
      title={custom ? "Here's how it will run" : "Here's what we found"}
      description={<span className="font-mono text-xs break-all">{draft.path}</span>}
      footer={
        <>
          {back}
          <div className="flex gap-2 phone:*:flex-1">
            <Button variant="outline" onClick={() => setEditing(true)}>
              <PencilIcon className="phone:hidden" />
              Change it
            </Button>
            <Button onClick={() => onNext(plan)}>
              Looks right
              <ArrowRightIcon />
            </Button>
          </div>
        </>
      }
    >
      <ul className="flex flex-col gap-2.5">
        {(custom ? [] : result.explanation).map((line) => (
          <li key={line} className="flex gap-3 text-sm">
            <CheckIcon className="mt-0.5 size-4 shrink-0 text-success-foreground" />
            {line}
          </li>
        ))}
      </ul>
      {result.warnings.map((w) => (
        <Alert key={w} tone="warning">
          {w}
        </Alert>
      ))}
      <div className="border-y border-border">
        <div className="flex items-center gap-2 border-b border-border bg-muted px-3.5 py-2 text-xs font-medium text-muted-foreground">
          <TerminalIcon className="size-3.5" />
          The exact commands
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 px-3.5 py-3 font-mono text-xs">
          {steps.map(([label, step], i) => (
            <div key={i} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-all">{[step.command, ...step.args].join(" ")}</dd>
            </div>
          ))}
          {plan.staticOutput !== undefined && (
            <div className="contents">
              <dt className="text-muted-foreground">Serve</dt>
              <dd>{plan.staticOutput === "." ? "the folder itself" : plan.staticOutput}</dd>
            </div>
          )}
        </dl>
      </div>
    </StepBody>
  );
}

/**
 * How to run an app, written by the person: for anything no detector knows (a game server, a
 * script, a binary), or to change what was found. They pick what it needs and give its commands.
 */
function WriteUpStep({
  draft,
  back,
  onNext,
}: {
  draft: Draft;
  back: ReactNode;
  onNext(plan: Plan): void;
}) {
  const found = draft.result.plan;
  const [form, setForm] = useState<PlanForm>(() => planFormOf(found));
  const [problem, setProblem] = useState<PlanProblem | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const result = planFromForm(form, found);
    if ("problem" in result) {
      setProblem(result.problem);
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>("input[data-problem-field]")?.focus(),
      );
      return;
    }
    onNext(result.plan);
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit} noValidate>
      <StepBody
        title={found ? "Change how it runs" : "Tell us how to run it"}
        description={<span className="font-mono text-xs break-all">{draft.path}</span>}
        footer={
          <>
            {back}
            <Button type="submit">
              Use these
              <ArrowRightIcon />
            </Button>
          </>
        }
      >
        {!found && (
          <Alert>
            We didn&apos;t recognise this app, but it can still run here. Say what it needs and the
            commands that install, build and start it, as you would in a terminal.
          </Alert>
        )}
        {/* Nothing found: the engine's only warning says what the note above already does. */}
        {found &&
          draft.result.warnings.map((w) => (
            <Alert key={w} tone="warning">
              {w}
            </Alert>
          ))}
        <PlanFormFields
          form={form}
          problem={problem}
          onChange={(patch) => {
            setProblem(null);
            setForm({ ...form, ...patch });
          }}
        />
      </StepBody>
    </form>
  );
}

function PersonalizeStep({
  connectionId,
  draft,
  onChange,
  onBack,
  onCreated,
}: {
  connectionId: string;
  draft: Draft;
  onChange(draft: Draft): void;
  onBack(): void;
  onCreated(projectId: string): void;
}) {
  const plan = draft.result.plan!;
  const create = useAction(async () => {
    const client = await daemon(connectionId);
    const project = await client.projects.create({
      name: draft.name.trim(),
      path: draft.path,
      plan,
      env: toEnvInput(plan.env, draft.settings),
    });
    if (draft.color || draft.icon) {
      await client.projects
        .update({ id: project.id, color: draft.color, icon: draft.icon })
        .catch(() => {});
    }
    refresh(projectsAtom(connectionId));
    onCreated(project.id);
  });
  const missing = plan.env.filter((v) => v.required && !draft.settings[v.key]?.trim());
  const preview: Pick<Project, "icon" | "color" | "services"> = {
    icon: draft.icon,
    color: draft.color,
    services: [
      { kind: plan.staticOutput !== undefined ? "static" : "web" } as Project["services"][number],
    ],
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void create.run();
  };

  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <StepBody
        title="Make it yours"
        description="Give it a name and a look so you can spot it in the list."
        footer={
          <>
            <Button variant="ghost" className="phone:hidden" onClick={onBack}>
              <ArrowLeftIcon />
              Back
            </Button>
            <div className="flex items-center gap-3 phone:flex-col phone:items-stretch">
              {missing.length > 0 && (
                <span className="text-xs text-muted-foreground">
                  Fill in {missing.map((v) => v.key).join(", ")}
                </span>
              )}
              <Button
                type="submit"
                disabled={!draft.name.trim() || missing.length > 0 || create.pending}
              >
                {create.pending ? <Loader2Icon className="animate-spin" /> : <RocketIcon />}
                <SwapLabel
                  show={create.pending ? "Launching…" : "Launch"}
                  all={["Launch", "Launching…"]}
                />
              </Button>
            </div>
          </>
        }
      >
        <div className="flex items-end gap-3">
          <AppIcon project={preview} className="mb-2.5 size-6" />
          <Field label="Name" className="flex-1">
            <Input
              value={draft.name}
              onChange={(e) => onChange({ ...draft, name: e.target.value })}
              maxLength={80}
              required
              // It has a name already; a phone's keyboard would only cover the rest.
              autoFocus={!isMobileApp()}
            />
          </Field>
        </div>
        <Field label="Color">
          <ColorPicker value={draft.color} onChange={(color) => onChange({ ...draft, color })} />
        </Field>
        <Field label="Icon">
          <IconPicker
            icons={APP_ICONS}
            value={draft.icon}
            color={colorValue(draft.color, "var(--foreground)")}
            onChange={(icon) => onChange({ ...draft, icon })}
          />
        </Field>
        {plan.env.length > 0 && (
          <div className="flex flex-col gap-4 border-t border-border pt-5">
            <div className="flex flex-col gap-0.5">
              <h3 className="text-sm font-semibold">Settings</h3>
              <p className="text-xs text-muted-foreground">
                From the app's .env.example. You can change them later.
              </p>
            </div>
            <SettingsFields
              vars={plan.env}
              values={draft.settings}
              onChange={(settings) => onChange({ ...draft, settings })}
            />
          </div>
        )}
        {create.error && <Alert tone="error">{create.error}</Alert>}
      </StepBody>
    </form>
  );
}

const PHASES = [
  { label: "Getting ready", states: ["queued", "preparing"] },
  { label: "Installing and building", states: ["building"] },
  { label: "Starting", states: ["starting"] },
  { label: "Running", states: ["running"] },
] as const;

function LaunchStep({
  connectionId,
  projectId,
  onRunning,
}: {
  connectionId: string;
  projectId: string;
  onRunning(running: boolean): void;
}) {
  const navigate = useNavigate();
  const project = useRemote(projectAtom(`${connectionId}:${projectId}`));
  const service = project?.services[0];
  const url = useAppUrl(connectionId, service);
  const deployment = service?.latestDeployment ?? null;
  const state = deployment?.state ?? "queued";
  const failed = state === "failed" || state === "crashed";
  const running = state === "running" && service?.status === "running";
  useEffect(() => onRunning(running), [onRunning, running]);
  const phase = running
    ? 3
    : PHASES.findIndex((p) => (p.states as readonly string[]).includes(state));
  const open = (tab?: "logs") => {
    closeAddApp();
    void navigate({
      to: tab ? "/w/$connectionId/p/$projectId/console" : "/w/$connectionId/p/$projectId",
      params: { connectionId, projectId },
    });
  };

  return (
    <StepBody
      title={
        running
          ? `${project?.name} is running`
          : failed
            ? "It didn't start"
            : `Launching ${project?.name ?? "your app"}`
      }
      description={
        running
          ? "It keeps running even when this app is closed."
          : failed
            ? (deployment?.error ?? "Something went wrong. The logs say what happened.")
            : "This can take a minute the first time while it installs."
      }
      footer={
        <>
          <Button variant="ghost" onClick={() => open("logs")}>
            <TerminalIcon />
            See output
          </Button>
          <Button onClick={() => open()} disabled={!running && !failed && isDeploying(deployment)}>
            <SwapLabel
              show={running ? "Open app" : failed ? "Open anyway" : "Working…"}
              all={["Working…", "Open anyway", "Open app"]}
            />
            <ArrowRightIcon />
          </Button>
        </>
      }
    >
      <ol className="flex flex-col gap-3">
        {PHASES.map((p, i) => {
          const done = running ? true : i < phase;
          const current = !running && !failed && i === phase;
          const broken = failed && i === Math.max(phase, 0);
          return (
            <li key={p.label} className="flex items-center gap-3 text-sm">
              <span className="flex size-5 items-center justify-center">
                {broken ? (
                  <XCircleIcon className="size-5 text-destructive-foreground" />
                ) : done ? (
                  <CheckIcon className="size-4.5 text-success-foreground transition-[scale,opacity] duration-200 ease-out starting:scale-90 starting:opacity-0" />
                ) : current ? (
                  <Loader2Icon className="size-4.5 animate-spin text-primary" />
                ) : (
                  <span className="size-1.5 rounded-full bg-border" />
                )}
              </span>
              <span className={cn(!done && !current && !broken && "text-muted-foreground")}>
                {p.label}
              </span>
            </li>
          );
        })}
      </ol>
      {failed && (
        <Alert tone="error" title={deploymentLabel(state).text}>
          <span className="flex items-center gap-1.5">
            <AlertTriangleIcon className="size-3.5" />
            Open the output to see what went wrong, fix it, then press Restart.
          </span>
        </Alert>
      )}
      {url && (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="self-start font-mono text-sm text-primary hover:underline"
        >
          {url}
        </a>
      )}
    </StepBody>
  );
}

/** A database from the catalogue (ADR-0053): pick one, name it, and it starts in Docker. */
function DatabaseSource({
  connectionId,
  onCreated,
  children,
}: {
  connectionId: string;
  onCreated(projectId: string): void;
  children: ReactNode;
}) {
  const [engine, setEngine] = useState<DatabaseEngine["id"]>("postgres");
  const [name, setName] = useState("");
  const create = useAction(async () => {
    const project = await (
      await daemon(connectionId)
    ).projects.createDatabase({
      engine,
      name: name.trim() || DATABASE_ENGINES.find((e) => e.id === engine)!.label,
    });
    refresh(projectsAtom(connectionId));
    onCreated(project.id);
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void create.run();
  };
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
      <StepBody
        title="Add a database"
        description="It runs in Docker on the engine's computer, with a user and password made for it. Connect apps to it from their settings."
        footer={
          <Button type="submit" disabled={create.pending}>
            <SwapLabel
              show={create.pending ? "Adding…" : "Add database"}
              all={["Add database", "Adding…"]}
            />
            <ArrowRightIcon />
          </Button>
        }
      >
        <div>{children}</div>
        <div
          role="radiogroup"
          aria-label="Database"
          className="grid grid-cols-2 gap-2 sm:grid-cols-3"
        >
          {DATABASE_ENGINES.map((e) => (
            <button
              key={e.id}
              type="button"
              role="radio"
              aria-checked={engine === e.id}
              onClick={() => setEngine(e.id)}
              className={cn(
                "flex flex-col items-start gap-0.5 rounded-xl border border-border px-3.5 py-3 text-start outline-none transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring",
                engine === e.id && "border-primary bg-primary/6 ring-1 ring-primary",
              )}
            >
              <span className="text-sm font-medium">{e.label}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {e.image.replace(/^docker\.io\/library\//, "")}
              </span>
            </button>
          ))}
        </div>
        <Field label="Name" description="How it shows in your apps list.">
          <Input
            value={name}
            placeholder={DATABASE_ENGINES.find((e) => e.id === engine)!.label}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        {create.error && <Alert tone="error">{create.error}</Alert>}
      </StepBody>
    </form>
  );
}
