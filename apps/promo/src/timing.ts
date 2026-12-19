/** Every scene's length, and when things happen in it, in frames at 30 fps. */
export const FPS = 30;
/** How long each scene overlaps the next. */
export const TRANSITION = 12;

export const SCENES = {
  hook: 84,
  problem: 120,
  reveal: 120,
  add: 180,
  recover: 168,
  share: 168,
  outro: 132,
} as const;

const lengths = Object.values(SCENES);
/** 900: thirty seconds. */
export const TOTAL = lengths.reduce((a, b) => a + b, 0) - TRANSITION * (lengths.length - 1);

/** The frame each scene starts on. Every one is on a beat of the music: 150 BPM, 12 frames a beat. */
export const STARTS = Object.fromEntries(
  Object.keys(SCENES).map((name, i) => [
    name,
    lengths.slice(0, i).reduce((a, b) => a + b, 0) - TRANSITION * i,
  ]),
) as Record<keyof typeof SCENES, number>;

/** Beats, counted from the start of their own scene. */
export const HOOK = { type: 4, perLetter: 1.5, swap: 42 } as const;
export const PROBLEM = { cards: 4, cardStep: 5, type: 12 } as const;
export const REVEAL = { logo: 4, name: 10, leave: 44, window: 49, rows: 57, click: 102 } as const;
export const ADD = {
  title: 4,
  leave: 32,
  window: 34,
  url: 46,
  click: 80,
  review: 90,
  launch: 130,
  /** When each launch step starts: preparing, building, starting, running. */
  phases: [130, 137, 145, 153],
} as const;
export const RECOVER = {
  title: 4,
  leave: 38,
  window: 40,
  crash: 74,
  restarting: 82,
  /** The camera goes up to the app's status, just before it's back. */
  up: 96,
  restarted: 120,
} as const;
export const SHARE = {
  title: 4,
  leave: 32,
  window: 34,
  click: 78,
  connecting: 92,
  online: 108,
} as const;
export const OUTRO = { logo: 8, line: 16, cta: 60 } as const;
