import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";

/**
 * Settings sections and rows: a titled group of rows separated by hairlines (no boxes), each
 * with its title and description on the left and its control on the right.
 */
export function SettingsSection({
  title,
  description,
  children,
  className,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  title?: ReactNode;
  description?: ReactNode;
}) {
  return (
    <section className={cn("flex flex-col", className)} {...props}>
      {(title || description) && (
        <div className="flex flex-col gap-0.5 pb-3">
          {title && <h2 className="text-sm font-semibold">{title}</h2>}
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
      )}
      <div className="border-t border-border *:border-b *:border-border/60 *:last:border-b-0 phone:rounded-2xl phone:border phone:bg-card phone:px-4">
        {children}
      </div>
    </section>
  );
}

export function SettingsRow({
  title,
  description,
  control,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  title: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
}) {
  return (
    <div className={cn("@container/row flex flex-col gap-3 py-3.5", className)} {...props}>
      <div className="flex flex-col gap-3 phone:has-[[data-control]>[role=switch]:only-child]:flex-row phone:has-[[data-control]>[role=switch]:only-child]:items-center phone:has-[[data-control]>[role=switch]:only-child]:justify-between phone:has-[[data-control]>span:only-child:not(:has(input))]:flex-row phone:has-[[data-control]>span:only-child:not(:has(input))]:items-center phone:has-[[data-control]>span:only-child:not(:has(input))]:justify-between @min-[32rem]/row:flex-row @min-[32rem]/row:items-center @min-[32rem]/row:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="text-sm font-medium">{title}</div>
          {description && <div className="text-xs text-muted-foreground">{description}</div>}
        </div>
        {control && (
          <div data-control className="flex shrink-0 items-center gap-2 phone:max-w-full">
            {control}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
