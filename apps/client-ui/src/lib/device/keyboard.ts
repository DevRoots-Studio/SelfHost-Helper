/**
 * Keep the field being typed in above the on-screen keyboard. The page shrinks when the keyboard
 * opens, but the browser only scrolls to a field the person tapped, not to one a form focused.
 */
export function followKeyboard(view: Window = window): () => void {
  let height = view.innerHeight;
  const onResize = () => {
    const shrunk = view.innerHeight < height;
    height = view.innerHeight;
    const field = view.document.activeElement;
    if (!shrunk || !field?.matches("input, textarea, [contenteditable]")) return;
    const { top, bottom } = field.getBoundingClientRect();
    if (top < 0 || bottom > height) field.scrollIntoView({ block: "center" });
  };
  view.addEventListener("resize", onResize);
  return () => view.removeEventListener("resize", onResize);
}
