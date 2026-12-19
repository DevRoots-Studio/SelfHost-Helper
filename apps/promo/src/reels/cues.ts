import { STARTS, type SceneName } from "./timing";

/** Raises everything below together, to about -14 LUFS, keeping the balance. */
export const MASTER = 5.1;

/** The music file starts on a beat, at 120 BPM. */
export const MUSIC = {
  src: "audio/music/laser-groove-120.mp3",
  volume: 0.25,
  /** Starts part way up, so the first beat is heard. */
  fadeIn: { frames: 12, from: 0.4 },
  fadeOut: 30,
  /** Steps back for the end card. */
  duck: { at: STARTS.end, frames: 20, by: 0.3 },
  /** Gives way for a moment under each big hit, so the two don't clip together. */
  dip: { frames: 4, back: 8, by: 0.45 },
} as const;

type Blip = `blip-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`;
type Sfx =
  | Blip
  | "beep"
  | "chime"
  | "click"
  | "crash"
  | "pop"
  | "pop-bright"
  | "roll"
  | "sub"
  | "swell"
  | "swell-end"
  | "thump"
  | "tick"
  | "whoosh";

export interface Cue {
  name: string;
  /** The frame it starts on, in the whole video. */
  from: number;
  sfx: Sfx;
  volume: number;
}

const on = (scene: SceneName, frame: number) => STARTS[scene] + frame;
const rising = (name: string, froms: number[], volume: number): Cue[] =>
  froms.map((from, i) => ({ name, from, sfx: `blip-${i + 1}` as Blip, volume }));
const each = (name: string, sfx: Sfx, froms: number[], volume: (i: number) => number): Cue[] =>
  froms.map((from, i) => ({ name, from, sfx, volume: volume(i) }));

/** A swell peaks 18 frames in and a whoosh 11, so they start early. */
export const CUES: readonly Cue[] = [
  { name: "localhost", from: 0, sfx: "beep", volume: 0.15 },
  { name: "Dive through the light", from: 57, sfx: "swell", volume: 0.19 },
  { name: "Statement", from: on("statement", 0), sfx: "sub", volume: 0.16 },
  ...rising("The light hops", [90, 105, 120, 135], 0.09),
  { name: "Into It runs", from: 157, sfx: "roll", volume: 0.1 },
  { name: "It runs", from: on("runs", 0), sfx: "thump", volume: 0.14 },
  ...rising("A name", [180, 195, 210, 225, 240, 255, 270, 285, 300], 0.06),
  { name: "The dark grows", from: 312, sfx: "swell", volume: 0.17 },
  { name: "Everything in one window", from: on("window", 0), sfx: "sub", volume: 0.18 },
  ...each("A screen steps past", "tick", [375, 390, 405, 420], () => 0.085),
  { name: "One screen grows", from: 424, sfx: "whoosh", volume: 0.14 },
  { name: "Into It does the work", from: 502, sfx: "roll", volume: 0.1 },
  ...each("A word", "pop", [510, 540, 600, 630], () => 0.12),
  { name: "run, the light turns green", from: 570, sfx: "chime", volume: 0.125 },
  { name: "Into 1 computer", from: 657, sfx: "swell", volume: 0.15 },
  { name: "1 computer", from: on("multiply", 0), sfx: "sub", volume: 0.16 },
  ...each("Lights multiply", "pop-bright", [690, 705, 720, 735], (i) => 0.085 + 0.01 * i),
  { name: "Lights open as screens", from: 754, sfx: "whoosh", volume: 0.15 },
  { name: "The wall", from: on("wall", 0), sfx: "thump", volume: 0.14 },
  { name: "SelfHost Helper", from: on("end", 0), sfx: "sub", volume: 0.18 },
  { name: "SelfHost Helper", from: on("end", 0), sfx: "crash", volume: 0.17 },
  { name: "The address", from: 855, sfx: "click", volume: 0.085 },
  { name: "Back to the start", from: 882, sfx: "swell-end", volume: 0.14 },
];

/** Where the music gives way. */
export const HITS = CUES.filter(({ sfx }) => sfx === "sub" || sfx === "thump").map((c) => c.from);
