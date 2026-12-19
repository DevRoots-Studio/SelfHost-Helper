import { continueRender, delayRender } from "remotion";

/** The client's fonts (its app.css declares them); no frame is drawn before they're in. */
const FACES = [
  '400 16px "Geist Variable"',
  '400 16px "Geist Mono Variable"',
  '400 16px "Instrument Serif"',
];

const handle = delayRender("Loading fonts");
Promise.all(FACES.map((face) => document.fonts.load(face)))
  .then((loaded) => {
    const missing = FACES.filter((_, i) => loaded[i]!.length === 0);
    if (missing.length) throw new Error(`Fonts not found: ${missing.join(", ")}`);
    continueRender(handle);
  })
  .catch((error: unknown) => {
    setTimeout(() => {
      throw error;
    });
  });
