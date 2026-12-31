/** What every screen has once it shows something: its page, its placeholder, or its title. */
const CONTENT = "main, h1, [aria-busy='true'], [role='alert']";

/**
 * Resolves once the page shows something, so the splash screen doesn't leave onto an empty one.
 * After `limitMs` it resolves anyway: a page that never appears shouldn't look like a frozen app.
 */
export async function pageShown(
  page: Pick<Document, "querySelector"> = document,
  nextFrame: () => Promise<number> = () => new Promise(requestAnimationFrame),
  limitMs = 6000,
): Promise<void> {
  const from = await nextFrame();
  let now = from;
  while (now - from < limitMs && !page.querySelector(CONTENT)) now = await nextFrame();
  // Found in the page; drawn a frame later.
  await nextFrame();
  await nextFrame();
}
