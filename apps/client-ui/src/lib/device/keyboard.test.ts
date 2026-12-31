import { describe, expect, it, vi } from "vitest";
import { followKeyboard } from "./keyboard";

/** A page 800 high whose focused element covers `top` to `top + 48`. */
function page(top: number, isField = true) {
  const scrollIntoView = vi.fn();
  const field = {
    matches: () => isField,
    getBoundingClientRect: () => ({ top, bottom: top + 48 }),
    scrollIntoView,
  };
  const view = Object.assign(new EventTarget(), {
    innerHeight: 800,
    document: { activeElement: field },
  });
  const resize = (height: number) => {
    view.innerHeight = height;
    view.dispatchEvent(new Event("resize"));
  };
  return { view: view as unknown as Window, resize, scrollIntoView };
}

describe("followKeyboard", () => {
  it("scrolls to a focused field the keyboard would cover", () => {
    const { view, resize, scrollIntoView } = page(600);
    const stop = followKeyboard(view);
    resize(500);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    stop();
    resize(400);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("leaves the page alone when the field is in view, isn't a field, or the keyboard closes", () => {
    const inView = page(100);
    followKeyboard(inView.view);
    inView.resize(500);
    expect(inView.scrollIntoView).not.toHaveBeenCalled();

    const button = page(600, false);
    followKeyboard(button.view);
    button.resize(500);
    expect(button.scrollIntoView).not.toHaveBeenCalled();

    const closing = page(900);
    followKeyboard(closing.view);
    closing.resize(850);
    expect(closing.scrollIntoView).not.toHaveBeenCalled();
  });
});
