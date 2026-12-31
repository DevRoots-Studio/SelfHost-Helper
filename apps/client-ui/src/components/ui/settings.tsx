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
      <div className="flex flex-col gap-3 phone:flex-row phone:flex-wrap phone:items-center phone:justify-between @min-[32rem]/row:flex-row @min-[32rem]/row:items-center @min-[32rem]/row:justify-between">
        <div className="flex min-w-0 flex-col gap-0.5 phone:flex-[1_1_9rem]">
          <div className="text-sm font-medium">{title}</div>
          {description && <div className="text-xs text-muted-foreground">{description}</div>}
        </div>
        {control && (
          <div
            data-control
            // A phone row: a switch, badge or button sits beside its title when there's room for
            // it there, else under it. Fields and choices always get the whole width.
            className={cn(
              "flex shrink-0 items-center gap-2 phone:max-w-full",
              "phone:has-[[role=combobox]]:w-full phone:has-[[role=group]]:w-full phone:has-[[data-slot=input]]:w-full phone:has-[input[type=range]]:w-full",
              "phone:*:has-[input[type=range]]:w-full phone:[&_input[type=range]]:min-w-0 phone:[&_input[type=range]]:flex-1",
              "phone:*:data-[slot=input]:w-auto phone:*:data-[slot=input]:flex-1 phone:[&>[role=combobox]]:min-w-0 phone:[&>[role=combobox]]:flex-1",
            )}
          >
            {control}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
