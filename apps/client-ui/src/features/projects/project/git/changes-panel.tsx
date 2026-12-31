import type { GitChange, GitFile, GitStatus, Service } from "@selfhost/contracts";
import {
  CheckIcon,
  MinusIcon,
  PencilIcon,
  PlusIcon,
  TriangleAlertIcon,
  Undo2Icon,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Alert,
  Button,
  ConfirmDialog,
  Field,
  Input,
  Kbd,
  Tooltip,
} from "../../../../components/ui";
import { daemon } from "../../../../lib/broker/atoms";
import { cn } from "../../../../lib/cn";
import { count } from "../../../../lib/count";
import { refresh } from "../../../../lib/state/registry";
import { useAction } from "../../../../lib/state/use-action";
import {
  gitBranchesAtom,
  gitLogAtom,
  gitStashesAtom,
  gitStatusAtom,
  gitTagsAtom,
} from "./git-atoms";

export interface Selection {
  path: string;
  /** Show the staged side (else what's in the working folder). */
  staged: boolean;
}

const LETTER: Record<GitChange, { letter: string; tone: string; label: string }> = {
  added: { letter: "A", tone: "text-success-foreground", label: "Added" },
  untracked: { letter: "U", tone: "text-success-foreground", label: "New" },
  modified: { letter: "M", tone: "text-warning-foreground", label: "Changed" },
  deleted: { letter: "D", tone: "text-destructive-foreground", label: "Deleted" },
  renamed: { letter: "R", tone: "text-info-foreground", label: "Renamed" },
  copied: { letter: "C", tone: "text-info-foreground", label: "Copied" },
  typechange: { letter: "T", tone: "text-warning-foreground", label: "Type changed" },
};

/** Refresh everything Git shows after a change. */
export function refreshGit(connectionId: string, serviceId: string) {
  const key = `${connectionId}:${serviceId}` as const;
  refresh(
    gitStatusAtom(key),
    gitBranchesAtom(key),
    gitLogAtom(`${key}:50`),
    gitStashesAtom(key),
    gitTagsAtom(key),
  );
}

/** The commit box and the changed files: conflicts, staged, and not staged yet. */
export function ChangesPanel({
  connectionId,
  service,
  status,
  write,
  selection,
  onSelect,
  className,
}: {
  connectionId: string;
  service: Service;
  status: GitStatus;
  write: boolean;
  selection: Selection | null;
  onSelect(selection: Selection): void;
  className?: string;
}) {
  const id = service.id;
  const conflicts = status.files.filter((f) => f.conflicted);
  const staged = status.files.filter((f) => f.staged && !f.conflicted);
  const unstaged = status.files.filter((f) => f.unstaged && !f.conflicted);
  const [discarding, setDiscarding] = useState<string[] | null>(null);
  // I3: every action ends by saying what happened, in a region that's on the page first.
  const [said, setSaid] = useState("");

  const call = useAction(
    async (
      fn: (git: Awaited<ReturnType<typeof daemon>>["git"]) => Promise<unknown>,
      done: string,
    ) => {
      setSaid("");
      await fn((await daemon(connectionId)).git);
      refreshGit(connectionId, id);
      setSaid(done);
    },
  );
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(""), 6000);
    return () => clearTimeout(timer);
  }, [said]);
  const what = (paths: string[], all: number) =>
    paths.length === 1 ? baseName(paths[0]!) : count(paths.length || all, "file", "files");
  const stage = (paths: string[]) =>
    void call.run((g) => g.stage({ id, paths }), `Staged ${what(paths, unstaged.length)}`);
  const unstage = (paths: string[]) =>
    void call.run((g) => g.unstage({ id, paths }), `Unstaged ${what(paths, staged.length)}`);

  return (
    <aside
      data-changes
      className={cn(
        "flex w-80 shrink-0 flex-col border-r border-border bg-sidebar/60 xl:w-96 @max-[40rem]:w-full @max-[40rem]:border-r-0",
        className,
      )}
    >
      {write && (
        <CommitBox
          connectionId={connectionId}
          service={service}
          status={status}
          stagedCount={staged.length}
          changedCount={unstaged.length}
        />
      )}
      {call.error && (
        <Alert className="mx-3 mt-2" tone="error">
          {call.error}
        </Alert>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto pb-[calc(1rem+var(--safe-bottom))]">
        {conflicts.length > 0 && (
          <Section title="Conflicts" count={conflicts.length} tone="text-destructive-foreground">
            {conflicts.map((f) => (
              <FileRow
                key={f.path}
                file={f}
                change={null}
                selected={selection?.path === f.path && !selection.staged}
                onSelect={() => onSelect({ path: f.path, staged: false })}
                onPrimary={write ? () => stage([f.path]) : undefined}
                actions={
                  write && (
                    <RowAction label="Mark as fixed (stage)" onClick={() => stage([f.path])}>
                      <CheckIcon />
                    </RowAction>
                  )
                }
              />
            ))}
          </Section>
        )}
        <Section
          title="Staged"
          count={staged.length}
          action={
            write &&
            staged.length > 0 && (
              <RowAction label="Unstage all" onClick={() => unstage([])}>
                <MinusIcon />
              </RowAction>
            )
          }
          empty="Stage files to choose what goes into the next commit."
        >
          {staged.map((f) => (
            <FileRow
              key={f.path}
              file={f}
              change={f.staged}
              selected={selection?.path === f.path && selection.staged}
              onSelect={() => onSelect({ path: f.path, staged: true })}
              onPrimary={write ? () => unstage([f.path]) : undefined}
              actions={
                write && (
                  <RowAction label="Unstage" onClick={() => unstage([f.path])}>
                    <MinusIcon />
                  </RowAction>
                )
              }
            />
          ))}
        </Section>
        <Section
          title="Changes"
          count={unstaged.length}
          action={
            write &&
            unstaged.length > 0 && (
              <>
                <RowAction
                  label="Discard all changes"
                  onClick={() => setDiscarding(unstaged.map((f) => f.path))}
                >
                  <Undo2Icon />
                </RowAction>
                <RowAction label="Stage all" onClick={() => stage([])}>
                  <PlusIcon />
                </RowAction>
              </>
            )
          }
          empty={
            staged.length ? "Everything else is unchanged." : "No changes since the last commit."
          }
        >
          {unstaged.map((f) => (
            <FileRow
              key={f.path}
              file={f}
              change={f.unstaged}
              selected={selection?.path === f.path && !selection.staged}
              onSelect={() => onSelect({ path: f.path, staged: false })}
              onPrimary={write ? () => stage([f.path]) : undefined}
              onDiscard={write ? () => setDiscarding([f.path]) : undefined}
              actions={
                write && (
                  <>
                    <RowAction label="Discard changes" onClick={() => setDiscarding([f.path])}>
                      <Undo2Icon />
                    </RowAction>
                    <RowAction label="Stage" onClick={() => stage([f.path])}>
                      <PlusIcon />
                    </RowAction>
                  </>
                )
              }
            />
          ))}
        </Section>
        {status.files.length >= 5000 && (
          <p className="px-4 pt-2 text-xs text-muted-foreground">
            Only the first 5,000 changed files are listed. A .gitignore file keeps folders like
            node_modules out.
          </p>
        )}
      </div>
      <ConfirmDialog
        open={discarding !== null}
        onOpenChange={(open) => !open && setDiscarding(null)}
        title={
          discarding?.length === 1
            ? `Discard changes to ${baseName(discarding[0]!)}?`
            : `Discard ${count(discarding?.length ?? 0, "change", "changes")}?`
        }
        description="The files go back to how they were in the last commit, and new files are deleted. This can't be undone."
        confirmLabel="Discard"
        pending={call.pending}
        onConfirm={() => {
          const paths = discarding ?? [];
          void call
            .run(
              (g) => g.discard({ id, paths }),
              `Discarded changes to ${what(paths, paths.length)}`,
            )
            .then(() => setDiscarding(null));
        }}
      />
    </aside>
  );
}

function CommitBox({
  connectionId,
  service,
  status,
  stagedCount,
  changedCount,
}: {
  connectionId: string;
  service: Service;
  status: GitStatus;
  stagedCount: number;
  changedCount: number;
}) {
  const [message, setMessage] = useState("");
  const [editingIdentity, setEditingIdentity] = useState(false);
  // I2: the button stays enabled; what's missing is said beside the message, on submit.
  const [missing, setMissing] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const id = service.id;
  const all = stagedCount === 0 && changedCount > 0;
  const commit = useAction(async () => {
    const git = (await daemon(connectionId)).git;
    if (all) await git.stage({ id, paths: [] });
    const { commit: made } = await git.commit({ id, message });
    setMessage("");
    refreshGit(connectionId, id);
    setSaid(`Committed ${made.short}: ${made.subject}`);
  });
  useEffect(() => {
    if (!said) return;
    const timer = setTimeout(() => setSaid(""), 6000);
    return () => clearTimeout(timer);
  }, [said]);
  const blocked = status.operation === "merge" && status.files.some((f) => f.conflicted);
  const reason = blocked
    ? "Fix the conflicts and stage them first."
    : !message.trim()
      ? "Write a commit message."
      : stagedCount === 0 && !all && status.operation !== "merge"
        ? "There's nothing to commit yet. Change a file first."
        : null;
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (commit.pending) return;
    setMissing(reason);
    setSaid("");
    if (reason) {
      box.current?.focus();
      return;
    }
    void commit.run();
  };
  const needsIdentity = !status.identity || editingIdentity;

  return (
    <div className="flex flex-col gap-2 border-b border-border p-3">
      {needsIdentity ? (
        <IdentityForm
          connectionId={connectionId}
          serviceId={id}
          status={status}
          onDone={() => setEditingIdentity(false)}
        />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-2">
          <textarea
            ref={box}
            aria-label="Commit message"
            aria-invalid={missing ? true : undefined}
            aria-describedby="commit-missing"
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              setMissing(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) submit();
            }}
            rows={3}
            placeholder={status.head ? "What did you change?" : "First commit"}
            className="min-h-16 w-full resize-y rounded-[var(--control-radius)] border border-input bg-background px-2.5 py-2 text-sm shadow-xs/5 outline-none placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/24 aria-invalid:border-destructive dark:bg-input/32"
          />
          {/* Its line is kept even when empty: the message appears as you press Commit, and
              would otherwise push the button down under the pointer. */}
          <p id="commit-missing" className="min-h-4 text-xs text-destructive-foreground">
            {missing}
          </p>
          <Button type="submit" disabled={commit.pending} className="w-full">
            <CheckIcon />
            {commit.pending
              ? "Committing…"
              : all
                ? `Commit all ${count(changedCount, "change", "changes")}`
                : `Commit${stagedCount ? ` ${stagedCount} staged` : ""}`}
            <Kbd className="ms-auto hidden opacity-70 sm:inline-flex touch:hidden">Ctrl ↵</Kbd>
          </Button>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="truncate">
              As {status.identity!.name} &lt;{status.identity!.email}&gt;
            </span>
            <button
              type="button"
              onClick={() => setEditingIdentity(true)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 hover:text-foreground touch:h-9 touch:px-2"
            >
              <PencilIcon className="size-3" />
              Change
            </button>
          </div>
          {commit.error && (
            <Alert tone="error" className="whitespace-pre-wrap">
              {commit.error}
            </Alert>
          )}
          <p role="status" className="text-xs text-success-foreground empty:hidden">
            {said}
          </p>
        </form>
      )}
    </div>
  );
}

function IdentityForm({
  connectionId,
  serviceId,
  status,
  onDone,
}: {
  connectionId: string;
  serviceId: string;
  status: GitStatus;
  onDone(): void;
}) {
  const [name, setName] = useState(status.identity?.name ?? "");
  const [email, setEmail] = useState(status.identity?.email ?? "");
  const [missing, setMissing] = useState<"name" | "email" | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const save = useAction(async () => {
    await (await daemon(connectionId)).git.setIdentity({ id: serviceId, name, email });
    refreshGit(connectionId, serviceId);
    onDone();
  });
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const gap = !name.trim() ? "name" : !email.includes("@") ? "email" : null;
        setMissing(gap);
        if (gap === "name") nameRef.current?.focus();
        else if (gap === "email") emailRef.current?.focus();
        else if (!save.pending) void save.run();
      }}
    >
      <p className="text-sm font-medium">Who's committing?</p>
      <p className="text-xs text-muted-foreground">
        Git puts a name and email on every commit. They're saved for this repository only.
      </p>
      <Field label="Name" error={missing === "name" ? "Enter your name." : undefined}>
        <Input
          ref={nameRef}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
        />
      </Field>
      <Field label="Email" error={missing === "email" ? "Enter an email with an @." : undefined}>
        <Input
          ref={emailRef}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.pending}>
          Save
        </Button>
        {status.identity && (
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        )}
      </div>
      {save.error && <p className="text-sm text-destructive-foreground">{save.error}</p>}
    </form>
  );
}

function Section({
  title,
  count,
  tone,
  action,
  empty,
  children,
}: {
  title: string;
  count: number;
  tone?: string;
  action?: ReactNode;
  empty?: string;
  children: ReactNode;
}) {
  return (
    <section className="pt-2">
      <div className="flex h-8 items-center justify-between ps-4 pe-2 touch:h-11">
        <h3
          className={cn(
            "flex items-center gap-1.5 text-xs font-semibold tracking-wider uppercase",
            tone ?? "text-muted-foreground",
          )}
        >
          {tone && <TriangleAlertIcon className="size-3.5" />}
          {title}
          <span className="rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
            {count}
          </span>
        </h3>
        <div className="flex items-center">{action}</div>
      </div>
      {count === 0 && empty ? (
        <p className="px-4 pb-1 text-xs text-muted-foreground/80">{empty}</p>
      ) : (
        <ul className="px-1.5">{children}</ul>
      )}
    </section>
  );
}

const baseName = (p: string) => p.replace(/\/$/, "").split("/").pop() ?? p;

function FileRow({
  file,
  change,
  selected,
  onSelect,
  onPrimary,
  onDiscard,
  actions,
}: {
  file: GitFile;
  change: GitChange | null;
  selected: boolean;
  onSelect(): void;
  /** Space: stage or unstage (L2's keyboard path). */
  onPrimary?: () => void;
  /** Delete: discard, through the confirm dialog. */
  onDiscard?: () => void;
  actions?: ReactNode;
}) {
  const name = baseName(file.path);
  const dir = file.path.replace(/\/$/, "").split("/").slice(0, -1).join("/");
  const mark = change
    ? LETTER[change]
    : { letter: "!", tone: "text-destructive-foreground", label: "Conflict" };
  // L1: the row is one button; its actions are siblings in the same <li>, after it.
  return (
    <li
      className={cn(
        "group flex h-7 touch:h-12 items-center rounded-md pe-1 hover:bg-accent/70",
        selected && "bg-accent text-accent-foreground",
      )}
    >
      <button
        type="button"
        data-change-row
        aria-current={selected || undefined}
        onClick={onSelect}
        onKeyDown={(e) => {
          if (e.key === " " && onPrimary) {
            e.preventDefault();
            onPrimary();
          } else if ((e.key === "Delete" || e.key === "Backspace") && onDiscard) {
            e.preventDefault();
            onDiscard();
          }
        }}
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-2.5 pe-1 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        title={file.from ? `${file.from} → ${file.path}` : file.path}
      >
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="truncate">{name}</span>
          {dir && <span className="truncate text-xs text-muted-foreground">{dir}</span>}
        </span>
        {/* L3: the letter stays, and its word is read. */}
        <span
          aria-hidden="true"
          className={cn("w-4 shrink-0 text-center font-mono text-xs font-semibold", mark.tone)}
        >
          {mark.letter}
        </span>
        <span className="sr-only">, {mark.label}</span>
      </button>
      {/* L2: actions are always there, quieter on rows that aren't selected. */}
      <span
        className={cn(
          "flex shrink-0 items-center",
          !selected &&
            "[&_button]:text-muted-foreground/60 group-hover:[&_button]:text-muted-foreground",
        )}
      >
        {actions}
      </span>
    </li>
  );
}

function RowAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <Tooltip content={label}>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label={label}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
      >
        {children}
      </Button>
    </Tooltip>
  );
}
