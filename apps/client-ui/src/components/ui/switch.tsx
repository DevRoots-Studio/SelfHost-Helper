import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/** An on/off switch with a squishy thumb (design: T3 Code). */
export function Switch({ className, ...props }: ComponentProps<typeof BaseSwitch.Root>) {
  return (
    <BaseSwitch.Root
      className={cn(
        "inline-flex h-[calc(var(--thumb-size)+2px)] w-[calc(var(--thumb-size)*2-2px)] shrink-0 cursor-pointer items-center rounded-full p-[2px] outline-none transition-[background-color,box-shadow] duration-200 relative [--thumb-size:--spacing(4)] touch:[--thumb-size:--spacing(6)] touch:before:absolute touch:before:-inset-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background data-checked:bg-primary data-unchecked:bg-input data-disabled:cursor-not-allowed data-disabled:opacity-60",
        className,
      )}
      {...props}
    >
      <BaseSwitch.Thumb className="pointer-events-none block size-[calc(var(--thumb-size)-2px)] origin-left rounded-full bg-background shadow-sm/5 [transition:translate_.15s,scale_.1s] in-[[role=switch]:active]:scale-x-110 data-checked:origin-right data-checked:translate-x-[calc(var(--thumb-size)-4px)] dark:data-unchecked:bg-muted-foreground" />
    </BaseSwitch.Root>
  );
}
