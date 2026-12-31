import { ContextMenu as BaseContextMenu } from "@base-ui/react/context-menu";
import { Menu as BaseMenu } from "@base-ui/react/menu";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";

export const popupSurface =
  "origin-(--transform-origin) rounded-lg border border-border bg-popover text-popover-foreground shadow-[0_16px_40px_-18px_rgb(0_0_0/45%)] outline-none transition-[scale,opacity] duration-150 ease-out data-ending-style:duration-100 data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)] app-no-drag";

const item =
  "flex min-h-7 cursor-default select-none items-center gap-2 rounded-sm px-2 py-1 text-sm text-foreground outline-none touch:min-h-12 touch:gap-3 touch:rounded-lg touch:px-3 touch:text-base data-disabled:pointer-events-none data-disabled:opacity-60 data-highlighted:bg-accent data-highlighted:text-accent-foreground data-[variant=destructive]:text-destructive-foreground [&>svg]:size-4 [&>svg]:shrink-0 [&>svg:not([class*='text-'])]:text-muted-foreground data-[variant=destructive]:[&>svg]:text-current";

/** A dropdown menu (design: T3 Code). */
export const Menu = BaseMenu.Root;
export const MenuTrigger = BaseMenu.Trigger;

export function MenuPopup({
  children,
  align = "start",
  sideOffset = 4,
  className,
}: {
  children: ReactNode;
  align?: "start" | "center" | "end";
  sideOffset?: number;
  className?: string;
}) {
  return (
    <BaseMenu.Portal>
      <BaseMenu.Positioner align={align} sideOffset={sideOffset} className="z-50">
        <BaseMenu.Popup
          className={cn(
            popupSurface,
            "min-w-44 p-1 touch:min-w-56 touch:rounded-2xl touch:p-1.5",
            className,
          )}
        >
          {children}
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  );
}

export function MenuItem({
  className,
  variant,
  ...props
}: ComponentProps<typeof BaseMenu.Item> & { variant?: "destructive" }) {
  return <BaseMenu.Item data-variant={variant} className={cn(item, className)} {...props} />;
}

export function MenuSeparator() {
  return <BaseMenu.Separator className="mx-2 my-1 h-px bg-border" />;
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <BaseMenu.Group>
      <BaseMenu.GroupLabel className="px-2 py-1.5 text-xs font-medium touch:px-3 touch:pt-2 text-muted-foreground">
        {children}
      </BaseMenu.GroupLabel>
    </BaseMenu.Group>
  );
}

/** A right-click menu on its children. */
export function ContextMenu({ menu, children }: { menu: ReactNode; children: ReactNode }) {
  // Nothing to offer (e.g. no permission): no menu at all, not an empty one.
  if (menu === null || menu === undefined || menu === false) return <div>{children}</div>;
  return (
    <BaseContextMenu.Root>
      <BaseContextMenu.Trigger render={<div className="touch:select-none" />}>
        {children}
      </BaseContextMenu.Trigger>
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-50">
          <BaseContextMenu.Popup
            className={cn(
              popupSurface,
              "min-w-44 p-1 touch:min-w-56 touch:rounded-2xl touch:p-1.5",
            )}
          >
            {menu}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  );
}

export function ContextMenuItem({
  className,
  variant,
  ...props
}: ComponentProps<typeof BaseContextMenu.Item> & { variant?: "destructive" }) {
  return <BaseContextMenu.Item data-variant={variant} className={cn(item, className)} {...props} />;
}

export function ContextMenuSeparator() {
  return <BaseContextMenu.Separator className="mx-2 my-1 h-px bg-border" />;
}
