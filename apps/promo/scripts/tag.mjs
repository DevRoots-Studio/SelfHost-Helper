// Writes who a rendered video belongs to, in place of what the tools that made it wrote.
// node scripts/tag.mjs out/reel.mp4 [more.mp4 ...]
import { execFileSync } from "node:child_process";
import { renameSync } from "node:fs";

const TAGS = {
  title: "SelfHost Helper",
  artist: "DevRoots Studio",
  // The music is someone else's, under its own license: public/audio/CREDITS.md.
  copyright: "© 2026 DevRoots Studio (music excluded)",
  date: "2026",
  comment: "https://github.com/DevRoots-Studio/SelfHost-Helper",
};

for (const file of process.argv.slice(2)) {
  const tagged = file.replace(/\.mp4$/, ".tagged.mp4");
  execFileSync(
    "remotion",
    [
      ...["ffmpeg", "-v", "error", "-y", "-i", file],
      // Picture and sound as they are; none of the old tags, and no encoder name.
      ...["-map", "0", "-c", "copy", "-map_metadata", "-1", "-fflags", "+bitexact"],
      // The encoder signs the picture stream itself too (H.264 unit 6).
      ...["-bsf:v", "filter_units=remove_types=6", "-movflags", "+faststart"],
      ...Object.entries(TAGS).flatMap(([key, value]) => ["-metadata", `${key}=${value}`]),
      tagged,
    ],
    { stdio: "inherit", shell: false },
  );
  renameSync(tagged, file);
}
