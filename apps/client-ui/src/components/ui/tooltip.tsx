import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";
import { isMobileApp } from "../../lib/device/phone";

/** One provider at the root so moving between tooltips is instant. */
export const TooltipProvider = BaseTooltip.Provider;

/** A small hint on hover or focus (design: T3 Code). `children` must be a single element. */
export function Tooltip({
  content,
  side = "top",
  children,
}: {
  content: ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  children: ReactElement;
}) {
  return (
    // Nothing hovers on a phone, and a hint after a tap covers what it opened.
    <BaseTooltip.Root disabled={isMobileApp()}>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6} className="z-[60]">
          <BaseTooltip.Popup className="origin-(--transform-origin) rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md transition-[scale,opacity] duration-125 ease-out data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:opacity-0 data-instant:duration-0">
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
