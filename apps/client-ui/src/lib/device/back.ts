import { useEffect, useRef } from "react";

type Handler = () => void;

/** Views that can step back, the newest last. */
const handlers: Handler[] = [];

/** While `active`, the system's back button runs `onBack` instead of leaving the screen. */
export function useBack(active: boolean, onBack: Handler): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => {
    if (!active) return;
    const handler = () => latest.current();
    handlers.push(handler);
    return () => {
      handlers.splice(handlers.indexOf(handler), 1);
    };
  }, [active]);
}

/** Open menus, lists, dialogs and sheets: the last one in the page is on top. */
const POPUPS =
  '[role="dialog"][data-open], [role="alertdialog"][data-open], [role="menu"][data-open], [role="listbox"][data-open]';

/**
 * One press of the back button: close what's on top, or step back in the view. False when
 * neither applies, and the screen itself should be left.
 */
export function goBack(page: Document = document): boolean {
  const popup = [...page.querySelectorAll<HTMLElement>(POPUPS)].at(-1);
  if (popup) {
    // As Escape does, so each popup's own rules hold: unsaved work asks, settings go up a level.
    const from = popup.contains(page.activeElement) ? page.activeElement! : popup;
    from.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    // Closing gives focus back to the button that opened it, ringed as if by the keyboard.
    setTimeout(() => {
      const focused = page.activeElement;
      if (focused?.matches("button, a")) (focused as HTMLElement).blur();
    }, 250);
    return true;
  }
  const handler = handlers.at(-1);
  handler?.();
  return handler !== undefined;
}
