import { Field as BaseField } from "@base-ui/react/field";
import { Input as BaseInput } from "@base-ui/react/input";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";

const frame =
  "relative inline-flex w-full rounded-lg border border-input bg-background text-sm touch:rounded-xl touch:text-base text-foreground shadow-xs/5 ring-ring/24 transition-shadow has-focus-visible:border-ring has-focus-visible:ring-[3px] has-aria-invalid:border-destructive/40 has-disabled:opacity-60 dark:bg-input/32";

/** A text input (design: T3 Code). Works inside `Field` for labels, hints and errors. */
export function Input({
  className,
  size = "default",
  start,
  end,
  ...props
}: Omit<ComponentProps<typeof BaseInput>, "size"> & {
  size?: "sm" | "default";
  /** Content before / after the text, e.g. an icon. */
  start?: ReactNode;
  end?: ReactNode;
}) {
  return (
    <span className={cn(frame, className)} data-slot="input">
      {start && (
        <span className="flex items-center ps-2.5 text-muted-foreground touch:ps-3.5 [&_svg]:size-4">
          {start}
        </span>
      )}
      <BaseInput
        className={cn(
          "w-full min-w-0 rounded-[inherit] bg-transparent px-2.5 outline-none touch:px-3.5 placeholder:text-muted-foreground/70",
          size === "sm" ? "h-7 text-xs touch:h-10 touch:text-sm" : "h-8 touch:h-12",
          start && "ps-1.5 touch:ps-2",
        )}
        {...props}
      />
      {end && <span className="flex items-center pe-1.5">{end}</span>}
    </span>
  );
}

/**
 * A labelled form field: label, control, optional description and error. Pass the control as
 * children (usually an `Input`).
 */
export function Field({
  label,
  description,
  error,
  className,
  children,
  ...props
}: ComponentProps<typeof BaseField.Root> & {
  label: ReactNode;
  description?: ReactNode;
  error?: ReactNode;
}) {
  return (
    <BaseField.Root
      className={cn("flex flex-col gap-1.5 phone:[&>[role=combobox]]:w-full", className)}
      invalid={!!error}
      {...props}
    >
      <BaseField.Label className="text-sm font-medium text-foreground">{label}</BaseField.Label>
      {children}
      {description && (
        <BaseField.Description className="text-xs text-muted-foreground">
          {description}
        </BaseField.Description>
      )}
      {error && (
        <BaseField.Error match className="text-xs text-destructive-foreground">
          {error}
        </BaseField.Error>
      )}
    </BaseField.Root>
  );
}
