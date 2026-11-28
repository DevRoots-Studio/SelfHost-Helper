import type { DetectionResult } from "@selfhost/contracts";
import { useNavigate } from "@tanstack/react-router";
import { FolderOpenIcon, SparklesIcon, TerminalIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Alert, Button, Field, Input, PageHeader, Panel } from "../../../components/ui";
import { daemon, useConnection } from "../../../lib/broker/atoms";
import { refresh } from "../../../lib/state/registry";
import { useAction } from "../../../lib/state/use-action";
import { projectsAtom } from "../atoms";
import { SettingsFields, initialSettings, toEnvInput, type SettingValues } from "./settings-fields";

/**
 * Add an app (09-detection-pipeline): choose a folder, review what we found in plain language,
 * fill in its settings, run it.
 */
export function AddAppFlow({ connectionId }: { connectionId: string }) {
  const [found, setFound] = useState<{ path: string; result: DetectionResult } | null>(null);
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-6 pt-4 pb-10">
      <PageHeader
        title="New app"
        description={
          found
            ? "Check what we found, then run it."
            : "Choose the folder with your website or app. Nothing runs until you say so."
        }
      />
      {found ? (
        <ReviewStep
          connectionId={connectionId}
          path={found.path}
          result={found.result}
          onBack={() => setFound(null)}
        />
      ) : (
        <FolderStep
          connectionId={connectionId}
          onFound={(path, result) => setFound({ path, result })}
        />
      )}
    </div>
  );
}

function FolderStep({
  connectionId,
  onFound,
}: {
  connectionId: string;
  onFound(path: string, result: DetectionResult): void;
}) {
  const [path, setPath] = useState("");
  // The native picker only makes sense when the daemon runs on this computer.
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
    void detect.run(path.trim());
  };

  return (
    <Panel bodyClassName="flex flex-col gap-5 p-5">
      {isLocal && (
        <button
          type="button"
          onClick={() => void choose()}
          disabled={detect.pending}
          className="group flex flex-col items-center gap-2 rounded-xl border border-dashed border-input px-6 py-8 text-center outline-none transition-colors hover:border-primary/50 hover:bg-primary/4 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary/10 text-primary transition-transform group-hover:scale-105">
            <FolderOpenIcon className="size-5" />
          </span>
          <span className="text-sm font-medium">
            {detect.pending ? "Looking at your folder…" : "Choose a folder"}
          </span>
          <span className="text-xs text-muted-foreground">
            A Node.js app or a plain website (HTML files)
          </span>
        </button>
      )}
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <Field label={isLocal ? "Or type its path" : "Folder on the server"}>
          <Input
            value={path}
            onChange={(e) => setPath(e.target.value)}
            placeholder={isLocal ? "C:\\Users\\you\\my-app" : "/home/you/my-app"}
            className="font-mono"
          />
        </Field>
        {detect.error && <Alert tone="error">{detect.error}</Alert>}
        <Button
          type="submit"
          variant="outline"
          className="self-start"
          disabled={!path.trim() || detect.pending}
        >
          {detect.pending ? "Looking…" : "Look at this folder"}
        </Button>
      </form>
    </Panel>
  );
}

function ReviewStep({
  connectionId,
  path,
  result,
  onBack,
}: {
  connectionId: string;
  path: string;
  result: DetectionResult;
  onBack(): void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState(result.suggestedName);
  const plan = result.plan;
  const [settings, setSettings] = useState<SettingValues>(() => initialSettings(plan?.env ?? []));
  const create = useAction(async () => {
    if (!plan) return;
    const project = await (
      await daemon(connectionId)
    ).projects.create({
      name: name.trim(),
      path,
      plan,
      env: toEnvInput(plan.env, settings),
    });
    refresh(projectsAtom(connectionId));
    await navigate({
      to: "/w/$connectionId/p/$projectId",
      params: { connectionId, projectId: project.id },
    });
  });

  if (!plan) {
    return (
      <Panel bodyClassName="flex flex-col gap-4 p-5">
        <Alert tone="warning" title="We couldn't tell what this is">
          Right now we can run Node.js apps and plain websites (HTML files). More kinds of apps are
          on the way.
        </Alert>
        {result.warnings.map((w) => (
          <Alert key={w}>{w}</Alert>
        ))}
        <Button variant="outline" className="self-start" onClick={onBack}>
          Choose another folder
        </Button>
      </Panel>
    );
  }

  const missing = plan.env.filter((v) => v.required && !settings[v.key]?.trim());
  const steps = [
    ...plan.install.map((s) => ["Install", s] as const),
    ...plan.build.map((s) => ["Build", s] as const),
    ...(plan.start ? [["Start", plan.start] as const] : []),
  ];
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void create.run();
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <Panel
        title={
          <span className="flex items-center gap-2">
            <SparklesIcon className="size-4 text-primary" />
            Here's what we found
          </span>
        }
        description={<span className="font-mono">{path}</span>}
        bodyClassName="flex flex-col gap-3"
      >
        <ul className="flex flex-col gap-1.5 text-sm">
          {result.explanation.map((line) => (
            <li key={line} className="flex gap-2">
              <span className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground/60" />
              {line}
            </li>
          ))}
        </ul>
        {result.warnings.map((w) => (
          <Alert key={w} tone="warning">
            {w}
          </Alert>
        ))}
      </Panel>

      <Panel title="Name and settings" bodyClassName="flex flex-col gap-4">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
        </Field>
        <SettingsFields vars={plan.env} values={settings} onChange={setSettings} />
      </Panel>

      <details className="group rounded-xl border border-border bg-card shadow-xs/5">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-medium select-none">
          <TerminalIcon className="size-4 text-muted-foreground" />
          Advanced: the exact commands
        </summary>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-t border-border px-4 py-3 font-mono text-xs">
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
      </details>

      {create.error && <Alert tone="error">{create.error}</Alert>}
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={!name.trim() || missing.length > 0 || create.pending}>
          {create.pending ? "Starting…" : "Run it"}
        </Button>
        <Button variant="outline" onClick={onBack}>
          Back
        </Button>
        {missing.length > 0 && (
          <span className="text-xs text-muted-foreground">
            Fill in {missing.map((v) => v.key).join(", ")} to continue.
          </span>
        )}
      </div>
    </form>
  );
}
