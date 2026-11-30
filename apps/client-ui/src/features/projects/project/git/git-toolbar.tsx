import type { GitStatus, Service } from "@selfhost/contracts";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  GitBranchIcon,
  GitMergeIcon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { Suspense, useState, type ReactNode } from "react";
import {
  Alert,
  Button,
  ConfirmDialog,
  Dialog,
  Field,
  Input,
  Menu,
  MenuItem,
  MenuLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  Tooltip,
} from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { count } from "../../../../lib/count";
import { errorMessage } from "../../../../lib/errors";
import { useRemote } from "../../../../lib/state/remote";
import { useAction } from "../../../../lib/state/use-action";
import { refreshGit } from "./changes-panel";
import { gitBranchesAtom } from "./git-atoms";

/** Branch, syncing with the remote, and what's going on (a merge that stopped, a push's result). */
export function GitToolbar({
  connectionId,
  service,
  status,
  write,
  children,
}: {
  connectionId: string;
  service: Service;
  status: GitStatus;
  write: boolean;
  children: ReactNode;
}) {
  const id = service.id;
  const [notice, setNotice] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [addingRemote, setAddingRemote] = useState(false);
  const [aborting, setAborting] = useState(false);
  const [switchError, setSwitchError] = useState<{ branch: string; error: string } | null>(null);

  const sync = useAction(async (what: "fetch" | "pull" | "push") => {
    setNotice(null);
    setSwitchError(null);
    const git = (await daemon(connectionId)).git;
    try {
      const { output } = await git[what]({ id });
      setNotice({ tone: "success", text: summary(what, output) });
    } finally {
      refreshGit(connectionId, id);
    }
  });
  const abort = useAction(async () => {
    await (await daemon(connectionId)).git.abort({ id });
    refreshGit(connectionId, id);
    setAborting(false);
  });
  const push = () => {
    if (status.remotes.length === 0) setAddingRemote(true);
    else void sync.run("push");
  };
  const conflicts = status.files.filter((f) => f.conflicted).length;

  return (
    <div className="shrink-0 border-b border-border">
      <div className="flex min-h-11 flex-wrap items-center gap-2 px-4 py-1.5">
        <Suspense fallback={<BranchButton label={status.branch ?? "…"} />}>
          <BranchMenu
            connectionId={connectionId}
            service={service}
            status={status}
            write={write}
            onSwitchError={setSwitchError}
          />
        </Suspense>
        {status.upstream ? (
          <Tooltip content={`Tracking ${status.upstream}`}>
            <span className="hidden items-center gap-2 font-mono text-xs text-muted-foreground tabular-nums sm:flex">
              {/* L3: the arrows are drawn; the words are read. */}
              <span aria-hidden="true" className="flex items-center gap-0.5">
                <ArrowUpIcon className="size-3" />
                {status.ahead}
              </span>
              <span aria-hidden="true" className="flex items-center gap-0.5">
                <ArrowDownIcon className="size-3" />
                {status.behind}
              </span>
              <span className="sr-only">
                {`${count(status.ahead, "commit", "commits")} to push, ${count(status.behind, "commit", "commits")} to pull, tracking ${status.upstream}`}
              </span>
            </span>
          </Tooltip>
        ) : (
          status.branch && (
            <span className="hidden text-xs text-muted-foreground sm:inline">
              Not on a remote yet
            </span>
          )
        )}
        <div className="flex-1" />
        {children}
        {write && (
          <div className="flex items-center gap-1">
            <Tooltip content="Check the remote for new commits">
              <Button
                variant="ghost"
                size="sm"
                aria-label="Fetch"
                disabled={sync.pending || status.remotes.length === 0}
                onClick={() => void sync.run("fetch")}
              >
                <RefreshCwIcon className={sync.pending ? "animate-spin" : undefined} />
                <span className="hidden lg:inline">Fetch</span>
              </Button>
            </Tooltip>
            <Button
              variant="outline"
              size="sm"
              disabled={sync.pending || !status.upstream}
              onClick={() => void sync.run("pull")}
            >
              <ArrowDownIcon />
              Pull{status.behind > 0 && ` ${status.behind}`}
            </Button>
            <Button
              variant={
                status.ahead > 0 || (!status.upstream && status.head) ? "default" : "outline"
              }
              size="sm"
              disabled={sync.pending || !status.branch || !status.head}
              onClick={push}
            >
              <ArrowUpIcon />
              {status.upstream ? `Push${status.ahead > 0 ? ` ${status.ahead}` : ""}` : "Publish"}
            </Button>
          </div>
        )}
      </div>
      {status.operation && (
        <div className="flex flex-wrap items-center gap-3 border-t border-warning/24 bg-warning/6 px-4 py-2 text-sm">
          <GitMergeIcon className="size-4 text-warning-foreground" />
          <span className="min-w-0 flex-1">
            {conflicts > 0
              ? `The ${status.operation} stopped: ${conflicts} ${conflicts === 1 ? "file has" : "files have"} conflicts. Fix ${conflicts === 1 ? "it" : "them"} in the Code tab, stage, and commit.`
              : `Conflicts fixed. Commit to finish the ${status.operation}.`}
          </span>
          {write && (
            <Button variant="outline" size="sm" onClick={() => setAborting(true)}>
              Stop the {status.operation}
            </Button>
          )}
        </div>
      )}
      {switchError && (
        <div className="px-4 pb-3">
          <SwitchError {...switchError} onDismiss={() => setSwitchError(null)} />
        </div>
      )}
      {/* I3: how a sync went is said here; the region is on the page before it. */}
      <p role="status" className="sr-only">
        {notice && !sync.error ? notice.text : ""}
      </p>
      {(notice || sync.error) && (
        <div className="px-4 pb-3">
          <Alert
            tone={sync.error ? "error" : notice!.tone}
            live={!!sync.error}
            action={
              <Button
                variant="ghost-muted"
                size="icon-xs"
                aria-label="Dismiss"
                onClick={() => {
                  setNotice(null);
                  sync.clearError();
                }}
              >
                <XIcon />
              </Button>
            }
          >
            <span className="whitespace-pre-wrap">{sync.error ?? notice!.text}</span>
          </Alert>
        </div>
      )}
      <AddRemoteDialog
        open={addingRemote}
        onOpenChange={setAddingRemote}
        connectionId={connectionId}
        serviceId={id}
        onAdded={() => void sync.run("push")}
      />
      <ConfirmDialog
        open={aborting}
        onOpenChange={setAborting}
        title={`Stop the ${status.operation ?? "merge"}?`}
        description="Your files go back to how they were before it started. Changes from the other branch are dropped."
        confirmLabel={`Stop the ${status.operation ?? "merge"}`}
        pending={abort.pending}
        error={abort.error}
        onConfirm={() => void abort.run()}
      />
    </div>
  );
}

/** One line on what a sync did, from Git's output. */
function summary(what: "fetch" | "pull" | "push", output: string): string {
  if (what === "pull") {
    if (/Already up to date/i.test(output)) return "Already up to date.";
    if (/CONFLICT/.test(output))
      return "Pulled, but some files have conflicts. They're listed below.";
    return "Pulled the latest commits.";
  }
  if (what === "push") {
    if (/Everything up-to-date/i.test(output)) return "Nothing new to push.";
    return "Pushed.";
  }
  return output ? "Fetched the latest from the remote." : "The remote has nothing new.";
}

function BranchButton({ label, ...props }: { label: string } & Record<string, unknown>) {
  return (
    <Button variant="outline" size="sm" className="max-w-64" {...props}>
      <GitBranchIcon />
      <span className="truncate">{label}</span>
      <ChevronDownIcon className="size-3.5 opacity-60" />
    </Button>
  );
}

/**
 * The files Git names after "…would be overwritten by checkout:", up to its advice
 * ("Please commit…", "Aborting"). The daemon trims the tab Git indents them with.
 */
export function blockingFiles(error: string): string[] {
  const lines = error.split("\n").map((l) => l.trim());
  const start = lines.findIndex((l) => /would be (overwritten|removed)/i.test(l));
  if (start === -1) return [];
  const files: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line || /^(Please|Aborting)/.test(line)) break;
    files.push(line);
  }
  return files;
}

/**
 * E1: a failed switch, whole and in plain words, with the output behind a disclosure and the
 * button that shows what's in the way.
 */
function SwitchError({
  branch,
  error,
  onDismiss,
}: {
  branch: string;
  error: string;
  onDismiss(): void;
}) {
  const blocking = blockingFiles(error);
  const sentence = blocking.length
    ? `Couldn't switch to ${branch}: your changes to ${blocking.length === 1 ? blocking[0] : count(blocking.length, "file", "files")} would be overwritten. Commit them or discard them first.`
    : `Couldn't switch to ${branch}.`;
  return (
    <Alert
      tone="error"
      title={sentence}
      action={
        <Button variant="ghost-muted" size="icon-xs" aria-label="Dismiss" onClick={onDismiss}>
          <XIcon />
        </Button>
      }
    >
      <div className="flex flex-col items-start gap-2">
        <details className="w-full">
          <summary className="cursor-pointer text-xs">Show full error</summary>
          <pre className="mt-1 max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap">
            {error}
          </pre>
        </details>
        {blocking.length > 0 && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => document.querySelector<HTMLElement>("[data-change-row]")?.focus()}
          >
            Show changes
          </Button>
        )}
      </div>
    </Alert>
  );
}

function BranchMenu({
  connectionId,
  service,
  status,
  write,
  onSwitchError,
}: {
  connectionId: string;
  service: Service;
  status: GitStatus;
  write: boolean;
  onSwitchError(error: { branch: string; error: string } | null): void;
}) {
  const id = service.id;
  const branches = useRemote(gitBranchesAtom(`${connectionId}:${id}`));
  const [creating, setCreating] = useState(false);
  const switching = useAction(async (branch: string) => {
    onSwitchError(null);
    try {
      await (await daemon(connectionId)).git.checkout({ id, branch });
    } catch (error) {
      onSwitchError({ branch, error: errorMessage(error) });
      throw error;
    }
    refreshGit(connectionId, id);
  });
  const locals = new Set(branches.local.map((b) => b.name));
  // Remote branches without a local one: switching to them creates it, tracking the remote.
  const remoteOnly = branches.remote.filter((r) => !locals.has(r.slice(r.indexOf("/") + 1)));
  const label = status.branch ?? (status.head ? `Detached at ${status.head}` : "main");

  return (
    <>
      <Menu>
        <MenuTrigger render={<BranchButton label={switching.pending ? "Switching…" : label} />} />
        <MenuPopup className="max-h-96 min-w-60 overflow-y-auto">
          <MenuLabel>Branches</MenuLabel>
          {branches.local.length === 0 && (
            <MenuItem disabled>{status.branch ?? "main"} (no commits yet)</MenuItem>
          )}
          {branches.local.map((b) => (
            <MenuItem
              key={b.name}
              disabled={!write}
              onClick={() => b.name !== branches.current && void switching.run(b.name)}
            >
              {b.name === branches.current ? <CheckIcon /> : <span className="size-4" />}
              <span className="truncate">{b.name}</span>
              {(b.ahead > 0 || b.behind > 0) && (
                <span className="ms-auto font-mono text-[11px] text-muted-foreground">
                  ↑{b.ahead} ↓{b.behind}
                </span>
              )}
            </MenuItem>
          ))}
          {remoteOnly.length > 0 && (
            <>
              <MenuSeparator />
              <MenuLabel>On the remote</MenuLabel>
              {remoteOnly.map((r) => (
                <MenuItem
                  key={r}
                  disabled={!write}
                  onClick={() => void switching.run(r.slice(r.indexOf("/") + 1))}
                >
                  <span className="size-4" />
                  <span className="truncate">{r}</span>
                </MenuItem>
              ))}
            </>
          )}
          {write && status.head && (
            <>
              <MenuSeparator />
              <MenuItem onClick={() => setCreating(true)}>
                <PlusIcon />
                New branch…
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
      <NewBranchDialog
        open={creating}
        onOpenChange={setCreating}
        connectionId={connectionId}
        serviceId={id}
        from={label}
      />
    </>
  );
}

function NewBranchDialog({
  open,
  onOpenChange,
  connectionId,
  serviceId,
  from,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  connectionId: string;
  serviceId: string;
  from: string;
}) {
  const [name, setName] = useState("");
  const create = useAction(async () => {
    await (
      await daemon(connectionId)
    ).git.checkout({ id: serviceId, branch: name.trim(), create: true });
    refreshGit(connectionId, serviceId);
    setName("");
    onOpenChange(false);
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New branch"
      description={`Starts from ${from}, with your changes kept.`}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="new-branch" disabled={!name.trim() || create.pending}>
            Create and switch
          </Button>
        </>
      }
    >
      <form
        id="new-branch"
        onSubmit={(e) => {
          e.preventDefault();
          void create.run();
        }}
      >
        <Field label="Name" error={create.error}>
          <Input
            autoFocus
            value={name}
            placeholder="feature/login"
            onChange={(e) => setName(e.target.value.replace(/\s+/g, "-"))}
          />
        </Field>
      </form>
    </Dialog>
  );
}

function AddRemoteDialog({
  open,
  onOpenChange,
  connectionId,
  serviceId,
  onAdded,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  connectionId: string;
  serviceId: string;
  onAdded(): void;
}) {
  const [url, setUrl] = useState("");
  const add = useAction(async () => {
    await (
      await daemon(connectionId)
    ).git.addRemote({ id: serviceId, name: "origin", url: url.trim() });
    refreshGit(connectionId, serviceId);
    onOpenChange(false);
    setUrl("");
    onAdded();
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Publish to a remote"
      description="Create an empty repository on GitHub, GitLab or elsewhere, then paste its address. Git signs in with the credentials already set up on the engine's computer."
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="add-remote" disabled={!url.trim() || add.pending}>
            Add and push
          </Button>
        </>
      }
    >
      <form
        id="add-remote"
        onSubmit={(e) => {
          e.preventDefault();
          void add.run();
        }}
      >
        <Field label="Repository address" error={add.error}>
          <Input
            autoFocus
            value={url}
            placeholder="https://github.com/you/app.git"
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
      </form>
    </Dialog>
  );
}
