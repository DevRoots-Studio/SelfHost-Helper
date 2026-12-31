import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";

/** A titled section separated by hairlines (no box), with optional description and actions. */
export function Panel({
  title,
  description,
  actions,
  className,
  bodyClassName,
  children,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col", className)} {...props}>
      {(title || actions) && (
        <header className="flex min-h-9 items-end justify-between gap-3 border-b border-border pb-2.5 phone:has-[[role=group]]:flex-wrap phone:has-[[role=group]]:border-b-0">
          <div className="flex min-w-0 flex-col gap-0.5">
            {title && <h2 className="truncate text-sm font-semibold">{title}</h2>}
            {description && <p className="text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions && (
            <div className="flex shrink-0 items-center gap-2 phone:has-[[role=group]]:w-full">
              {actions}
            </div>
          )}
        </header>
      )}
      <div className={cn("py-3", bodyClassName)}>{children}</div>
    </section>
  );
}

/** A page title row: title, optional description and actions. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="truncate font-heading text-3xl phone:whitespace-normal leading-tight tracking-tight">
          {title}
        </h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
