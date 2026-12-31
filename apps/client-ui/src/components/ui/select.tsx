import { Select as BaseSelect } from "@base-ui/react/select";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { cn } from "../../lib/cn";
import { popupSurface } from "./menu";

export interface SelectOption<V extends string> {
  value: V;
  label: string;
  /** Renders this option's label in the given CSS font-family stack. */
  fontFamily?: string;
  /** Shown but not choosable (e.g. Docker when it isn't installed). */
  disabled?: boolean;
}

/** A compact select (design: T3 Code). */
export function Select<V extends string>({
  value,
  onValueChange,
  options,
  className,
  "aria-label": ariaLabel,
  disabled,
}: {
  value: V;
  onValueChange(value: V): void;
  options: readonly SelectOption<V>[];
  className?: string;
  "aria-label"?: string;
  disabled?: boolean;
}) {
  return (
    <BaseSelect.Root
      value={value}
      onValueChange={(v) => v !== null && onValueChange(v)}
      items={options}
      disabled={disabled}
    >
      <BaseSelect.Trigger
        aria-label={ariaLabel}
        className={cn(
          "relative inline-flex h-8 max-w-full min-w-36 cursor-pointer items-center justify-between gap-2 rounded-lg border border-input bg-background px-2.5 text-sm text-foreground shadow-xs/5 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/24 data-disabled:opacity-60 touch:h-11 touch:rounded-xl touch:px-3.5 dark:bg-input/32",
          className,
        )}
      >
        <BaseSelect.Value className="min-w-0 truncate" />
        <BaseSelect.Icon className="shrink-0 text-muted-foreground">
          <ChevronsUpDownIcon className="size-3.5" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
          <BaseSelect.Popup
            className={cn(
              popupSurface,
              "max-h-(--available-height) min-w-(--anchor-width) overflow-y-auto p-1 touch:rounded-2xl touch:p-1.5",
            )}
          >
            {options.map((o) => (
              <BaseSelect.Item
                key={o.value}
                value={o.value}
                disabled={o.disabled}
                style={o.fontFamily ? { fontFamily: o.fontFamily } : undefined}
                className="grid min-h-7 cursor-default data-disabled:opacity-50 grid-cols-[1fr_auto] items-center gap-3 rounded-sm px-2 py-1 text-sm outline-none select-none data-highlighted:bg-accent touch:min-h-12 touch:rounded-lg touch:px-3 touch:text-base"
              >
                <BaseSelect.ItemText>{o.label}</BaseSelect.ItemText>
                <BaseSelect.ItemIndicator>
                  <CheckIcon className="size-3.5" />
                </BaseSelect.ItemIndicator>
              </BaseSelect.Item>
            ))}
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}
