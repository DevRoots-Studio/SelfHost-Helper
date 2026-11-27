import type { DetectionResult, Plan } from "@selfhost/contracts";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button, Card, Field, Notice } from "../../../components/ui";
import { keys, useConnection, useDaemon } from "../../../lib/broker/hooks";
import { errorMessage } from "../../../lib/errors";
import { SettingsFields, initialSettings, toEnvInput, type SettingValues } from "./settings-fields";

/**
 * Add an app (09-detection-pipeline): choose a folder, review what we found in plain language,
 * fill in its settings, run it.
 */
export function AddAppFlow({ connectionId }: { connectionId: string }) {
  const [found, setFound] = useState<{ path: string; result: DetectionResult } | null>(null);
  return found ? (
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
  );
}

function FolderStep({
  connectionId,
  onFound,
}: {
  connectionId: string;
  onFound(path: string, result: DetectionResult): void;
}) {
  const daemon = useDaemon(connectionId);
  const [path, setPath] = useState("");
  const detect = useMutation({
    mutationFn: (folder: string) => daemon.projects.detect({ path: folder }),
    onSuccess: (result, folder) => onFound(folder, result),
  });
  // The native picker only makes sense when the daemon runs on this computer.
  const isLocal = useConnection(connectionId)?.kind === "local" && !!window.selfhost;

  const choose = async () => {
    const picked = await window.selfhost?.pickFolder();
    if (picked) {
      setPath(picked);
      detect.mutate(picked);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    detect.mutate(path.trim());
  };

  return (
    <Card title="Add an app">
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Choose the folder with your website or app. We'll look at it and suggest how to run it;
          nothing runs until you say so.
        </p>
        {isLocal && (
          <Button type="button" className="self-start" onClick={() => void choose()}>
            Choose folder…
          </Button>
        )}
        <Field
          label={isLocal ? "Or type the folder's path" : "Folder on the server"}
          value={path}
          onChange={(e) => setPath(e.target.value)}
          placeholder={isLocal ? "C:\\Users\\you\\my-app" : "/home/you/my-app"}
        />
        {detect.isError && <Notice tone="error">{errorMessage(detect.error)}</Notice>}
        <Button
          type="submit"
          variant="secondary"
          className="self-start"
          disabled={!path.trim() || detect.isPending}
        >
          {detect.isPending ? "Looking…" : "Look at this folder"}
        </Button>
      </form>
    </Card>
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
  const daemon = useDaemon(connectionId);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(result.suggestedName);
  const plan = result.plan;
  const [settings, setSettings] = useState<SettingValues>(() => initialSettings(plan?.env ?? []));

  const create = useMutation({
    mutationFn: (p: Plan) =>
      daemon.projects.create({
        name: name.trim(),
        path,
        plan: p,
        env: toEnvInput(p.env, settings),
      }),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({ queryKey: keys.daemon(connectionId, "projects") });
      await navigate({
        to: "/w/$connectionId/p/$projectId",
        params: { connectionId, projectId: project.id },
      });
    },
  });

  if (!plan) {
    return (
      <Card title="We couldn't tell what this is">
        <div className="flex flex-col gap-3">
          {result.warnings.map((w) => (
            <Notice key={w}>{w}</Notice>
          ))}
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            Right now we can run Node.js apps and plain websites (HTML files). More kinds of apps
            are on the way.
          </p>
          <Button variant="secondary" className="self-start" onClick={onBack}>
            Choose another folder
          </Button>
        </div>
      </Card>
    );
  }

  const missing = plan.env.filter((v) => v.required && !settings[v.key]?.trim());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    create.mutate(plan);
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <Card title="Here's what we found">
        <ul className="mb-3 flex list-disc flex-col gap-1 pl-5 text-sm">
          {result.explanation.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        {result.warnings.map((w) => (
          <Notice key={w}>{w}</Notice>
        ))}
        <p className="mt-3 truncate text-xs text-neutral-500" title={path}>
          Folder: {path}
        </p>
      </Card>

      <Card title="Name and settings">
        <div className="flex flex-col gap-3">
          <Field
            label="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            required
          />
          <SettingsFields vars={plan.env} values={settings} onChange={setSettings} />
        </div>
      </Card>

      <details className="rounded-lg border border-neutral-200 p-4 text-sm dark:border-neutral-800">
        <summary className="cursor-pointer font-medium">Advanced: the exact commands</summary>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs">
          {[
            ...plan.install.map((s) => ["Install", s] as const),
            ...plan.build.map((s) => ["Build", s] as const),
            ...(plan.start ? [["Start", plan.start] as const] : []),
          ].map(([label, step], i) => (
            <div key={i} className="contents">
              <dt className="text-neutral-500">{label}</dt>
              <dd>{[step.command, ...step.args].join(" ")}</dd>
            </div>
          ))}
          {plan.staticOutput !== undefined && (
            <div className="contents">
              <dt className="text-neutral-500">Serve</dt>
              <dd>{plan.staticOutput === "." ? "the folder itself" : plan.staticOutput}</dd>
            </div>
          )}
        </dl>
      </details>

      {create.isError && <Notice tone="error">{errorMessage(create.error)}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" disabled={!name.trim() || missing.length > 0 || create.isPending}>
          {create.isPending ? "Starting…" : "Run it"}
        </Button>
        <Button type="button" variant="secondary" onClick={onBack}>
          Back
        </Button>
      </div>
      {missing.length > 0 && (
        <p className="text-xs text-neutral-500">
          Fill in {missing.map((v) => v.key).join(", ")} to continue.
        </p>
      )}
    </form>
  );
}
