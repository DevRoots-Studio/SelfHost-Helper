/** 120 BPM at 30 fps: a beat is 15 frames, and every scene starts on one. */
export const BEAT = 15;
export const SIZE = { width: 1080, height: 1920 };

export const SCENES = {
  hook: 75,
  statement: 90,
  runs: 165,
  window: 180,
  work: 165,
  multiply: 90,
  wall: 60,
  end: 75,
} as const;
export type SceneName = keyof typeof SCENES;

export const STARTS = {} as Record<SceneName, number>;
let at = 0;
for (const name of Object.keys(SCENES) as SceneName[]) {
  STARTS[name] = at;
  at += SCENES[name];
}
export const TOTAL = at;
