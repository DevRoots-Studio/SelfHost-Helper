import { describe, expect, it } from "vitest";
import { DEVICE_BOOT_SCRIPT, isPhoneSize } from "./phone";

const view = (innerWidth: number, width: number, height: number) =>
  ({ innerWidth, screen: { width, height } }) as Window;

describe("isPhoneSize", () => {
  it("holds for a phone, upright or turned", () => {
    expect(isPhoneSize(view(412, 412, 915), true)).toBe(true);
    expect(isPhoneSize(view(915, 915, 412), true)).toBe(true);
  });

  it("holds for a tablet only in a narrow split", () => {
    expect(isPhoneSize(view(800, 800, 1280), true)).toBe(false);
    expect(isPhoneSize(view(400, 800, 1280), true)).toBe(true);
    // Text twice the size leaves a small tablet a phone's room.
    expect(isPhoneSize(view(800, 800, 1280), true, 2)).toBe(true);
    expect(isPhoneSize(view(800, 800, 1280), true, 1.3)).toBe(false);
  });

  it("never holds for a small window on a computer", () => {
    expect(isPhoneSize(view(430, 1920, 1080), false)).toBe(false);
  });
});

/** Runs the boot script the way the page does, and answers what it set on <html>. */
function boot(width: number, textScale: number | undefined, platform = "android") {
  const set: Record<string, string | boolean> = {};
  let resized = () => {};
  const page = {
    window: { selfhost: { platform, ...(textScale && { textScale: () => textScale }) } },
    document: {
      documentElement: {
        setAttribute: (name: string) => (set[name] = true),
        toggleAttribute: (name: string, on: boolean) => (set[name] = on),
        style: { setProperty: (name: string, value: string) => (set[name] = value) },
      },
    },
    innerWidth: width,
    screen: { width, height: 800 },
    addEventListener: (_: string, listener: () => void) => (resized = listener),
  };
  new Function(...Object.keys(page), DEVICE_BOOT_SCRIPT)(...Object.values(page));
  return { set, resized: () => resized(), page };
}

describe("the system's text size", () => {
  const scale = (width: number, asked?: number) => Number(boot(width, asked).set["--text-scale"]);

  it("is followed where the screen has room", () => {
    expect(scale(412, 1)).toBe(1);
    expect(scale(412, 1.15)).toBe(1.15);
    expect(scale(412, 0.85)).toBe(0.85);
  });

  it("stops where the layout would get narrower than it's made for", () => {
    expect(scale(360, 1.3)).toBe(360 / 320);
    expect(scale(320, 2)).toBe(1);
    // A phone narrower than that gets everything a little smaller instead of squeezed.
    expect(scale(300, 1)).toBe(300 / 320);
    expect(scale(200, 1)).toBe(0.85);
  });

  it("gives a small tablet the phone layout when text is very large", () => {
    expect(boot(800, 1).set["data-phone"]).toBe(false);
    expect(boot(800, 2).set["data-phone"]).toBe(true);
  });

  it("is normal in an app that doesn't say", () => {
    expect(scale(412)).toBe(1);
  });

  it("is looked at again when the window changes", () => {
    const { set, resized, page } = boot(412, 1);
    page.window.selfhost.textScale = () => 1.2;
    resized();
    expect(set["--text-scale"]).toBe("1.2");
  });

  it("isn't touched on a computer", () => {
    expect(boot(1920, 1.5, "win32").set).toEqual({});
  });
});
