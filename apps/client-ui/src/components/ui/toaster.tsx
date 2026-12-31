import { useAtomValue } from "@effect/atom-react";
import {
  CheckIcon,
  InfoIcon,
  Loader2Icon,
  TriangleAlertIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { Toaster as Sonner } from "sonner";
import { cn } from "../../lib/cn";
import { resolvedThemeAtom } from "../../lib/theme/theme";
import { buttonVariants } from "./button";

/** The icon in a soft chip of its tone, so a glance tells success from trouble. */
function Chip({ icon: Icon, className }: { icon: LucideIcon; className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-6 items-center justify-center rounded-full", className)}
    >
      <Icon className="size-3.5" strokeWidth={2.5} />
    </span>
  );
}

const icons = {
  success: <Chip icon={CheckIcon} className="bg-success/14 text-success-foreground" />,
  error: <Chip icon={XIcon} className="bg-destructive/12 text-destructive-foreground" />,
  warning: <Chip icon={TriangleAlertIcon} className="bg-warning/16 text-warning-foreground" />,
  info: <Chip icon={InfoIcon} className="bg-info/12 text-info-foreground" />,
  loading: <Chip icon={Loader2Icon} className="bg-primary/10 text-primary [&_svg]:animate-spin" />,
};

/**
 * Toasts (Sonner, by Emil Kowalski): for results that land away from where you're looking (an
 * app that finished starting while you're in another tab, a sync, a copy from a menu that closed).
 * Results next to their control stay inline. Sonner's own motion (enter from the edge, stack,
 * swipe to dismiss, none under reduced motion) is kept; the surface is the app's popover.
 */
export function Toaster() {
  const theme = useAtomValue(resolvedThemeAtom);
  return (
    <Sonner
      theme={theme}
      position="bottom-right"
      // Above the Code tab's status bar and the Console's prompt line, and above the card that
      // says there's a phone app while it's there (features/phone-app/phone-app-notice.tsx).
      offset={{ bottom: "max(44px, calc(var(--notice-height, 0px) + 28px))", right: 16 }}
      // On phones, over the bar at the bottom and clear of the gesture area. Sonner uses this in
      // narrow desktop windows too, where the card can be there.
      mobileOffset={{
        bottom: "max(calc(5.25rem + var(--safe-bottom)), calc(var(--notice-height, 0px) + 28px))",
        left: 12,
        right: 12,
      }}
      gap={10}
      visibleToasts={4}
      duration={4500}
      icons={icons}
      containerAriaLabel="Notifications"
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: cn(
            "group/toast pointer-events-auto flex w-(--width) items-start gap-3 rounded-xl border border-border bg-popover p-3 pe-3.5 font-sans text-sm text-popover-foreground phone:flex-wrap phone:rounded-2xl phone:pe-11",
            "shadow-[0_12px_32px_-12px_--theme(--color-black/24%),0_2px_6px_-2px_--theme(--color-black/8%)] dark:shadow-[0_12px_32px_-8px_--theme(--color-black/64%)] dark:ring-1 dark:ring-white/4",
          ),
          icon: "mt-px shrink-0",
          // Sonner floats its spinner over the middle of the toast; ours is an icon like the rest.
          loader: "static! transform-none!",
          // On a phone the words get the whole width and the button goes under them.
          content: "flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5 phone:basis-3/5",
          title: "leading-5 font-medium",
          description: "line-clamp-6 text-[13px] leading-5 wrap-anywhere text-muted-foreground",
          actionButton: cn(
            buttonVariants({ variant: "outline", size: "xs" }),
            "mt-0.5 self-start phone:ms-9",
          ),
          cancelButton: cn(buttonVariants({ variant: "ghost-muted", size: "xs" }), "mt-0.5"),
          closeButton: cn(
            "absolute -top-2 -left-2 flex size-5 cursor-pointer items-center justify-center rounded-full border border-border bg-popover text-muted-foreground opacity-0 shadow-xs transition-opacity duration-150 group-hover/toast:opacity-100 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring touch:-top-3 touch:-left-2 touch:size-8 touch:opacity-100 phone:top-1.5 phone:right-1.5 phone:left-auto phone:border-transparent phone:bg-transparent phone:shadow-none [&_svg]:size-3 touch:[&_svg]:size-4",
          ),
        },
      }}
    />
  );
}
