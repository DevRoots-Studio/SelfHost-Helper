import type { EnvVar, Service } from "@selfhost/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button, Card, Notice } from "../../../components/ui";
import { keys, useDaemon } from "../../../lib/broker/hooks";
import { errorMessage } from "../../../lib/errors";
import { useMe } from "../../workspace/use-workspace";

interface Row {
  key: string;
  value: string;
  secret: boolean;
  /** A stored secret the user hasn't changed (its value isn't sent). */
  keep: boolean;
}

const toRows = (vars: EnvVar[]): Row[] =>
  vars.map((v) => ({
    key: v.key,
    value: v.value ?? "",
    secret: v.secret,
    keep: v.secret && v.value === null,
  }));

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The app's settings (environment variables). Changes apply on the next start. */
export function SettingsPanel({
  connectionId,
  service,
}: {
  connectionId: string;
  service: Service;
}) {
  const daemon = useDaemon(connectionId);
  const queryClient = useQueryClient();
  const { can } = useMe(connectionId);
  const queryKey = keys.daemon(connectionId, "env", service.id);
  const { data } = useQuery({
    queryKey,
    queryFn: () => daemon.services.env({ id: service.id }),
    enabled: can("ENV_VIEW"),
  });
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    if (data) setRows(toRows(data));
  }, [data]);
  const save = useMutation({
    mutationFn: () =>
      daemon.services.setEnv({
        id: service.id,
        vars: rows
          .filter((r) => r.key.trim())
          .map((r) => ({ key: r.key.trim(), value: r.keep ? null : r.value, secret: r.secret })),
      }),
    onSuccess: (saved) => queryClient.setQueryData(queryKey, saved),
  });

  if (!can("ENV_VIEW")) return null;
  const editable = can("ENV_EDIT");
  const update = (i: number, patch: Partial<Row>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const invalid = rows.some((r) => r.key.trim() && !KEY.test(r.key.trim()));

  return (
    <Card title="Settings">
      <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
        Values your app reads from its environment. Changes apply the next time it starts. PORT is
        set for you.
      </p>
      <div className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              aria-label="Name"
              className="w-40 rounded-md border border-neutral-300 bg-transparent px-2 py-1 font-mono text-sm dark:border-neutral-700"
              value={r.key}
              disabled={!editable}
              onChange={(e) => update(i, { key: e.target.value })}
            />
            <input
              aria-label="Value"
              type={r.secret ? "password" : "text"}
              autoComplete="off"
              className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-transparent px-2 py-1 font-mono text-sm dark:border-neutral-700"
              value={r.value}
              placeholder={r.keep ? "Hidden — type to replace" : ""}
              disabled={!editable}
              onChange={(e) => update(i, { value: e.target.value, keep: false })}
            />
            <label className="flex items-center gap-1 text-xs text-neutral-500">
              <input
                type="checkbox"
                checked={r.secret}
                disabled={!editable || r.keep}
                onChange={(e) => update(i, { secret: e.target.checked })}
              />
              Secret
            </label>
            {editable && (
              <button
                type="button"
                aria-label={`Remove ${r.key}`}
                className="text-neutral-400 hover:text-red-500"
                onClick={() => setRows(rows.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {rows.length === 0 && <p className="text-sm text-neutral-500">No settings yet.</p>}
        {invalid && (
          <Notice tone="error">
            Names may use letters, digits and _ and can't start with a digit.
          </Notice>
        )}
        {save.isError && <Notice tone="error">{errorMessage(save.error)}</Notice>}
        {save.isSuccess && <Notice>Saved. Start the app again to use the new values.</Notice>}
        {editable && (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() => setRows([...rows, { key: "", value: "", secret: false, keep: false }])}
            >
              Add setting
            </Button>
            <Button onClick={() => save.mutate()} disabled={invalid || save.isPending}>
              {save.isPending ? "Saving…" : "Save"}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
