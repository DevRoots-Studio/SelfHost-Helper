import { AlertDialog as BaseAlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Button } from "./button";
import { SwapLabel } from "./swap-label";

const backdropBase = "fixed inset-0 z-50 bg-black/32 backdrop-blur-[2px]";
const backdropMotion =
  "transition-opacity duration-200 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-150";
const backdrop = cn(backdropBase, backdropMotion);
const popupBase =
  "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100vh-4rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl outline-none app-no-drag";
// In with the drawer curve; out quicker, since closing is the app answering.
const popupMotion =
  "transition-[scale,opacity] duration-200 ease-drawer data-starting-style:scale-98 data-starting-style:opacity-0 data-ending-style:scale-98 data-ending-style:opacity-0 data-ending-style:duration-150 data-ending-style:ease-out";
const popup = cn(popupBase, popupMotion);
/** On phones a dialog is a sheet from the bottom edge, over the keyboard when it's open. */
const sheet =
  "phone:inset-x-0 phone:top-auto phone:bottom-0 phone:max-h-[calc(100dvh-var(--safe-top)-1rem)] phone:w-full phone:max-w-none phone:translate-x-0 phone:translate-y-0 phone:rounded-t-3xl phone:rounded-b-none phone:border-x-0 phone:border-b-0 phone:pb-(--safe-bottom) phone:transition-[translate] phone:duration-300 phone:data-starting-style:translate-y-full phone:data-starting-style:scale-100 phone:data-starting-style:opacity-100 phone:data-ending-style:translate-y-full phone:data-ending-style:scale-100 phone:data-ending-style:opacity-100 phone:data-ending-style:duration-200 motion-reduce:transition-none";
/** On phones a large window is a screen of its own, pushed over the one it came from. */
const screen =
  "phone:inset-0 phone:h-full phone:max-h-none phone:w-full phone:max-w-none phone:translate-x-0 phone:translate-y-0 phone:rounded-none phone:border-0 phone:pt-(--safe-top) phone:shadow-none phone:transition-[translate] phone:duration-300 phone:data-starting-style:translate-x-full phone:data-starting-style:scale-100 phone:data-starting-style:opacity-100 phone:data-ending-style:translate-x-full phone:data-ending-style:scale-100 phone:data-ending-style:opacity-100 phone:data-ending-style:duration-200 motion-reduce:transition-none";

/** A modal dialog with a title, body and footer (design: T3 Code). */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={backdrop} />
        <BaseDialog.Popup className={cn(popup, sheet, "max-w-lg", className)}>
          <div className="flex items-start justify-between gap-4 px-5 pt-5">
            <div className="flex flex-col gap-1">
              <BaseDialog.Title className="text-base font-semibold">{title}</BaseDialog.Title>
              {description && (
                <BaseDialog.Description className="text-sm text-muted-foreground">
                  {description}
                </BaseDialog.Description>
              )}
            </div>
            <BaseDialog.Close render={<Button variant="ghost-muted" size="icon-sm" />}>
              <XIcon />
              <span className="sr-only">Close</span>
            </BaseDialog.Close>
          </div>
          {children && <div className="relative min-h-0 overflow-y-auto px-5 py-4">{children}</div>}
          {footer && (
            <div className="flex justify-end gap-2 border-t border-border px-5 py-3 touch:*:flex-1">
              {footer}
            </div>
          )}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/**
 * A large window-like modal (design: T3 Code settings): no built-in header, the content lays
 * itself out. Used for Settings and Add app.
 */
export function Modal({
  open,
  onOpenChange,
  label,
  className,
  children,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={backdrop} />
        <BaseDialog.Popup
          aria-label={label}
          className={cn(
            popup,
            screen,
            "h-[min(44rem,calc(100vh-5rem))] max-w-5xl overflow-clip bg-background shadow-2xl/40",
            className,
          )}
        >
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/** Close button for a Modal. */
export function ModalClose({ className }: { className?: string }) {
  return (
    <BaseDialog.Close
      render={<Button variant="ghost-muted" size="icon-sm" className={className} />}
    >
      <XIcon />
      <span className="sr-only">Close</span>
    </BaseDialog.Close>
  );
}

/** Title for a Modal (for screen readers and the header). */
export const ModalTitle = BaseDialog.Title;

/** Ask before something that can't be undone. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pendingLabel,
  pending,
  onConfirm,
  error,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: ReactNode;
  description: ReactNode;
  confirmLabel: string;
  /** Shown while `pending` (e.g. "Removing…"), in the same width as `confirmLabel`. */
  pendingLabel?: string;
  pending?: boolean;
  onConfirm(): void;
  error?: ReactNode;
}) {
  return (
    <BaseAlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseAlertDialog.Portal>
        <BaseAlertDialog.Backdrop className={backdrop} />
        <BaseAlertDialog.Popup className={cn(popup, "max-w-md gap-4 p-5")}>
          <div className="flex flex-col gap-1.5">
            <BaseAlertDialog.Title className="text-base font-semibold">
              {title}
            </BaseAlertDialog.Title>
            <BaseAlertDialog.Description className="text-sm text-muted-foreground">
              {description}
            </BaseAlertDialog.Description>
          </div>
          {error && <p className="text-sm text-destructive-foreground">{error}</p>}
          <div className="flex justify-end gap-2">
            <BaseAlertDialog.Close render={<Button variant="outline" />}>
              Cancel
            </BaseAlertDialog.Close>
            <Button variant="destructive" disabled={pending} onClick={onConfirm}>
              <SwapLabel
                show={pending && pendingLabel ? pendingLabel : confirmLabel}
                all={[confirmLabel, pendingLabel]}
              />
            </Button>
          </div>
        </BaseAlertDialog.Popup>
      </BaseAlertDialog.Portal>
    </BaseAlertDialog.Root>
  );
}

/**
 * W1: the one dialog for unsaved work. It names the file, says what's lost, and offers Save as
 * the primary, so closing never asks a yes/no question.
 */
export function UnsavedDialog({
  name,
  open,
  pending,
  error,
  onSave,
  onDiscard,
  onCancel,
}: {
  /** The file, e.g. "server.js"; null while closed. */
  name: string | null;
  open: boolean;
  pending?: boolean;
  error?: ReactNode;
  onSave(): void;
  onDiscard(): void;
  onCancel(): void;
}) {
  // Keep the name through the closing animation.
  const last = useRef(name);
  if (name) last.current = name;
  return (
    <BaseAlertDialog.Root open={open} onOpenChange={(next) => !next && onCancel()}>
      <BaseAlertDialog.Portal>
        <BaseAlertDialog.Backdrop className={backdrop} />
        <BaseAlertDialog.Popup className={cn(popup, "max-w-md gap-4 p-5")}>
          <div className="flex flex-col gap-1.5">
            <BaseAlertDialog.Title className="text-base font-semibold">
              Save changes to {last.current}?
            </BaseAlertDialog.Title>
            <BaseAlertDialog.Description className="text-sm text-muted-foreground">
              Your changes are lost if you don't save them.
            </BaseAlertDialog.Description>
          </div>
          {error && <p className="text-sm text-destructive-foreground">{error}</p>}
          <div className="flex flex-wrap items-center gap-2 phone:flex-col-reverse phone:items-stretch">
            <Button variant="ghost" onClick={onDiscard} disabled={pending}>
              Don't save
            </Button>
            <span className="flex-1 phone:hidden" />
            <BaseAlertDialog.Close render={<Button variant="outline" />}>
              Cancel
            </BaseAlertDialog.Close>
            <Button autoFocus onClick={onSave} disabled={pending}>
              <SwapLabel show={pending ? "Saving…" : "Save"} all={["Save", "Saving…"]} />
            </Button>
          </div>
        </BaseAlertDialog.Popup>
      </BaseAlertDialog.Portal>
    </BaseAlertDialog.Root>
  );
}

/** A search-style dialog anchored near the top, with no header (quick open, command palette). */
export function CommandDialog({
  open,
  onOpenChange,
  label,
  children,
  className,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        {/* No motion: a palette opened from the keyboard many times an hour should just be there. */}
        <BaseDialog.Backdrop className={cn(backdropBase, "bg-black/16 backdrop-blur-none")} />
        <BaseDialog.Popup
          aria-label={label}
          className={cn(
            popupBase,
            "top-[14vh] max-w-xl -translate-y-0 overflow-hidden rounded-xl phone:top-[calc(var(--safe-top)+0.5rem)] phone:max-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom)-1rem)]",
            className,
          )}
        >
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
