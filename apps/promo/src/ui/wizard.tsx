import { Button, Field, Input, SegmentedControl } from "@app/components/ui";
import { StepBody, repoName } from "@app/features/projects/add-app/add-app-dialog";
import { cn } from "@app/lib/cn";
import {
  CheckIcon,
  DatabaseIcon,
  FolderOpenIcon,
  GitBranchIcon,
  Loader2Icon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";

/** The dialog's own size (max-w-4xl, 38rem). */
export const WIZARD = { width: 896, height: 608 };

const STEPS = [
  { title: "Choose a folder", hint: "Where your app lives" },
  { title: "Check what we found", hint: "How it will run" },
  { title: "Make it yours", hint: "Name, look and settings" },
  { title: "Launch", hint: "Install and start" },
];

/**
 * The Add app dialog's frame: its list of steps, and the step's own component inside. The client
 * keeps the step in local state, moved by clicks; here the frame decides it.
 */
export function WizardFrame({
  step,
  launched = false,
  children,
}: {
  step: number;
  launched?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full">
      <aside className="flex w-64 shrink-0 flex-col gap-6 border-r border-border bg-sidebar px-5 py-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-base font-semibold tracking-tight">Add an app</h1>
          <p className="text-xs text-muted-foreground">Nothing runs until you launch it.</p>
        </div>
        <ol className="relative flex flex-col gap-1">
          {STEPS.map((s, i) => {
            const done = i < step || (i === 3 && launched);
            const current = i === step;
            return (
              <li key={s.title} className="relative flex gap-3 pb-5 last:pb-0">
                {i < STEPS.length - 1 && (
                  <span
                    className={cn(
                      "absolute top-7 bottom-0 left-3.25 w-px",
                      i < step ? "bg-primary/50" : "bg-border",
                    )}
                  />
                )}
                <span
                  className={cn(
                    "relative z-10 flex size-6.5 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
                    done && "border-primary bg-primary text-primary-foreground",
                    current && !done && "border-primary text-primary ring-4 ring-primary/12",
                    !done && !current && "border-border text-muted-foreground",
                  )}
                >
                  {done ? <CheckIcon className="size-3.5" /> : i + 1}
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
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex justify-end px-4 pt-3">
          <Button variant="ghost-muted" size="icon-sm" aria-label="Close">
            <XIcon />
          </Button>
        </div>
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}

const PARENT = "/home/sam/apps";

/** The "From Git" source, which types into its own state in the client, with `url` given here. */
export function GitSource({
  url,
  typing,
  cloning,
}: {
  url: string;
  typing: boolean;
  cloning: boolean;
}) {
  return (
    <StepBody
      title="Where's your app?"
      description="Paste a repository's address. It's copied to this computer, then we work out how to run it."
    >
      <div>
        <SegmentedControl
          aria-label="Where the app comes from"
          value="git"
          onValueChange={() => {}}
          options={[
            { value: "folder", label: "A folder", icon: <FolderOpenIcon /> },
            { value: "git", label: "From Git", icon: <GitBranchIcon /> },
            { value: "database", label: "A database", icon: <DatabaseIcon /> },
          ]}
        />
      </div>
      <div className="flex flex-col gap-4">
        <Field label="Repository address">
          <Input
            value={typing ? `${url}|` : url}
            readOnly
            placeholder="https://github.com/you/my-app.git"
            className={cn("font-mono", !cloning && "border-ring ring-[3px]")}
          />
        </Field>
        <Field
          label="Put it in"
          description={
            url ? (
              <span>
                Into{" "}
                <span className="font-mono">
                  {PARENT}/{repoName(url)}
                </span>
              </span>
            ) : (
              "A new folder named after the repository is made here."
            )
          }
        >
          <div className="flex gap-2">
            <Input value={PARENT} readOnly className="flex-1 font-mono" />
            <Button variant="outline">Choose…</Button>
          </div>
        </Field>
        <div>
          <Button data-clone disabled={!url}>
            {cloning ? <Loader2Icon className="animate-spin" /> : <GitBranchIcon />}
            {cloning ? "Cloning…" : "Clone and look"}
          </Button>
        </div>
      </div>
    </StepBody>
  );
}
