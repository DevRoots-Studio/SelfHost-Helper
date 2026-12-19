# Promo style guide

Read from 173 frames of the "Introducing Google Vids" promo (2 fps) and 15 fps strips of its key
moves. Timings are in frames at 30 fps. Our brand: the app's own blue, Geist, and light theme.

## Colour

- Canvas is near-white (`#fbfcfb`). Text cards sit on it with nothing else.
- UI sits on a soft, blurred blue/cyan/lilac wash, strongest at the edges.
- One loud moment only: a full-bleed blue gradient (the app icon's `#5b7bff` to `#2639c9`) with
  white text.
- Text is dark grey. Only the key word is coloured: a blue gradient that slides across it.

## Type and text cards

- Regular to medium weight, tight tracking, sentence case. Never bold.
- 2 to 5 words, centred. Typed with a tall thin caret, or word by word (about 4 frames apart,
  rising a few pixels).
- A card holds about half a second once complete.
- The camera moves on text: it starts close on the caret and pulls back, or dives into the key word.

## Motion

- Fast start, long soft landing: about `cubic-bezier(0.16, 1, 0.3, 1)` over 15 to 25 frames. No
  overshoot.
- UI parts fly in from in front of the camera: oversized, off their spot and slightly blurred, then
  settle into place, about 2 to 4 frames apart.
- Nothing is ever fully still: a slow drift or push keeps going during holds.
- Click: the target shrinks to about 0.93 for 3 to 4 frames, tints blue, then comes back.

## Cursor

- An oversized white hand with a thick black outline and a soft shadow. It glides in from a corner
  on a curve.

## Transitions

- The thing just clicked drives the change: its colour blooms out to fill the frame, or the camera
  dives through it.
- No slide or wipe decks, and no plain crossfades.
