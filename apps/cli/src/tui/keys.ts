/** Decode raw terminal stdin chunks into structured key events. */

export type KeyEvent =
  | {
      type:
        | "up"
        | "down"
        | "left"
        | "right"
        | "tab"
        | "shift-tab"
        | "enter"
        | "escape"
        | "backspace"
        | "pageup"
        | "pagedown"
        | "home"
        | "end"
        | "ctrl-c";
    }
  | { type: "char"; char: string };

/** Parse a raw UTF-8 stdin chunk into one or more key events. */
export function parseKeys(input: string): KeyEvent[] {
  const events: KeyEvent[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i]!;

    if (ch === "\u0003") {
      events.push({ type: "ctrl-c" });
      i++;
      continue;
    }
    if (ch === "\r" || ch === "\n") {
      events.push({ type: "enter" });
      if (ch === "\r" && input[i + 1] === "\n") i += 2;
      else i++;
      continue;
    }
    if (ch === "\t") {
      events.push({ type: "tab" });
      i++;
      continue;
    }
    if (ch === "\u007f" || ch === "\b") {
      events.push({ type: "backspace" });
      i++;
      continue;
    }

    if (ch === "\x1b") {
      const next = input[i + 1];
      if (next === "[") {
        const third = input[i + 2];
        if (third === "A") {
          events.push({ type: "up" });
          i += 3;
          continue;
        }
        if (third === "B") {
          events.push({ type: "down" });
          i += 3;
          continue;
        }
        if (third === "C") {
          events.push({ type: "right" });
          i += 3;
          continue;
        }
        if (third === "D") {
          events.push({ type: "left" });
          i += 3;
          continue;
        }
        if (third === "Z") {
          events.push({ type: "shift-tab" });
          i += 3;
          continue;
        }
        if (third === "H") {
          events.push({ type: "home" });
          i += 3;
          continue;
        }
        if (third === "F") {
          events.push({ type: "end" });
          i += 3;
          continue;
        }
        if (third === "5" && input[i + 3] === "~") {
          events.push({ type: "pageup" });
          i += 4;
          continue;
        }
        if (third === "6" && input[i + 3] === "~") {
          events.push({ type: "pagedown" });
          i += 4;
          continue;
        }
        if ((third === "1" || third === "7") && input[i + 3] === "~") {
          events.push({ type: "home" });
          i += 4;
          continue;
        }
        if ((third === "4" || third === "8") && input[i + 3] === "~") {
          events.push({ type: "end" });
          i += 4;
          continue;
        }
        // Skip unknown CSI sequence cleanly.
        let end = i + 2;
        while (end < input.length && !/[@-~]/.test(input[end]!)) end++;
        i = Math.min(input.length, end + 1);
        continue;
      }
      if (next === "O") {
        const third = input[i + 2];
        if (third === "A") events.push({ type: "up" });
        else if (third === "B") events.push({ type: "down" });
        else if (third === "C") events.push({ type: "right" });
        else if (third === "D") events.push({ type: "left" });
        else if (third === "H") events.push({ type: "home" });
        else if (third === "F") events.push({ type: "end" });
        i += 3;
        continue;
      }
      events.push({ type: "escape" });
      i++;
      continue;
    }

    if (ch >= " ") {
      events.push({ type: "char", char: ch });
    }
    i++;
  }

  return events;
}
