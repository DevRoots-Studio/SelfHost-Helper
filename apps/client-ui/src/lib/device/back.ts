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
 * Closing gives focus back to the button that opened it, ringed as if by the keyboard, once the
 * popup has gone. After the back button nobody is on a keyboard.
 */
function dropReturnedFocus(page: Document): void {
  const drop = ({ target }: FocusEvent) => {
    if (target instanceof HTMLElement && target.matches("button, a")) target.blur();
  };
  page.addEventListener("focusin", drop);
  setTimeout(() => page.removeEventListener("focusin", drop), 1000);
}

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
    dropReturnedFocus(page);
    return true;
  }
  const handler = handlers.at(-1);
  handler?.();
  return handler !== undefined;
}
