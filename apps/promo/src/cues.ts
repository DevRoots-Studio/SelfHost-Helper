import { ADD, HOOK, OUTRO, RECOVER, REVEAL, SCENES, SHARE, STARTS } from "./timing";

/** The music, one version of the video each: public/audio/music/<name>.mp3. */
export const TRACKS = ["blip-stream", "slow-jam", "cipher"] as const;
export type Track = (typeof TRACKS)[number];

/** Raises everything below together, to about -16 LUFS for each track, keeping the balance. */
export const MASTER: Record<Track, number> = {
  "blip-stream": 3.8,
  "slow-jam": 3.95,
  cipher: 3.8,
};

/** The track files start on a downbeat, so frame 0 is beat 1. */
export const MUSIC = {
  volume: 0.25,
  /** Starts part way up, so the first downbeat is heard. */
  fadeIn: { frames: 12, from: 0.4 },
  fadeOut: 30,
  /** Steps back for the button. */
  duck: { at: STARTS.outro + OUTRO.cta, frames: 20, by: 0.3 },
} as const;

type Sfx = "tick" | "pop" | "pop-bright" | "whoosh" | "thump" | "click" | "chime";

export interface Cue {
  name: string;
  /** The frame it's heard on, in the whole video. */
  at: number;
  sfx: Sfx;
  volume: number;
}

const on = (scene: keyof typeof SCENES, frame: number) => STARTS[scene] + frame;

/** A whoosh swells for this long before its peak, so it starts early. */
export const LEAD: Partial<Record<Sfx, number>> = { whoosh: 11 };
/** Where a whoosh peaks: the middle of the transition it belongs to. */
const MID = 6;

export const CUES: readonly Cue[] = [
  { name: "Typing", at: on("hook", HOOK.type), sfx: "tick", volume: 0.06 },
  { name: "Typing", at: on("hook", HOOK.type + 9), sfx: "tick", volume: 0.06 },
  { name: "Typing", at: on("hook", HOOK.type + 18), sfx: "tick", volume: 0.06 },
  { name: "Now host it", at: on("hook", HOOK.swap), sfx: "pop", volume: 0.16 },
  { name: "Into Problem", at: on("problem", MID), sfx: "whoosh", volume: 0.14 },
  { name: "Card 1 lands", at: on("problem", 12), sfx: "thump", volume: 0.12 },
  { name: "Card 3 lands", at: on("problem", 24), sfx: "thump", volume: 0.12 },
  { name: "Card 5 lands", at: on("problem", 34), sfx: "thump", volume: 0.12 },
  { name: "Into Reveal", at: on("reveal", MID), sfx: "whoosh", volume: 0.18 },
  { name: "Logo lands", at: on("reveal", REVEAL.logo + 8), sfx: "pop-bright", volume: 0.2 },
  { name: "Home lands", at: on("reveal", REVEAL.window + 8), sfx: "thump", volume: 0.12 },
  { name: "Click New app", at: on("reveal", REVEAL.click), sfx: "click", volume: 0.18 },
  { name: "Typing", at: on("add", ADD.url), sfx: "tick", volume: 0.06 },
  { name: "Typing", at: on("add", ADD.url + 9), sfx: "tick", volume: 0.06 },
  { name: "Typing", at: on("add", ADD.url + 18), sfx: "tick", volume: 0.06 },
  { name: "Click Clone", at: on("add", ADD.click), sfx: "click", volume: 0.18 },
  { name: "Shop is running", at: on("add", ADD.phases[3]), sfx: "chime", volume: 0.12 },
  { name: "Into Recover", at: on("recover", MID), sfx: "whoosh", volume: 0.12 },
  { name: "Running again", at: on("recover", RECOVER.restarted), sfx: "chime", volume: 0.15 },
  { name: "Into Share", at: on("share", MID), sfx: "whoosh", volume: 0.12 },
  { name: "Click Put it online", at: on("share", SHARE.click), sfx: "click", volume: 0.18 },
  { name: "Online", at: on("share", SHARE.online), sfx: "chime", volume: 0.2 },
  { name: "Into Outro", at: on("outro", MID), sfx: "whoosh", volume: 0.18 },
  { name: "Get it on GitHub", at: on("outro", OUTRO.cta), sfx: "pop-bright", volume: 0.2 },
];
