import type { Step } from "@selfhost/contracts";

/** Anything a shell would act on: pipes, chaining, redirects, substitution, globs. */
const SHELL_FEATURES = /[|&;<>`*]|\$\(/;

/** Quote an argument so `fromLine` reads it back as one word. */
function quote(arg: string): string {
  if (arg !== "" && !/[\s"']/.test(arg)) return arg;
  if (!arg.includes('"')) return `"${arg}"`;
  if (!arg.includes("'")) return `'${arg}'`;
  return `"${arg.replace(/"/g, '\\"')}"`;
}

/** A step as the one line a person would type in a terminal. */
export function toLine(step: Step): string {
  if (step.shell) return [step.command, ...step.args].join(" ");
  return [step.command, ...step.args].map(quote).join(" ");
}

/** Split a line into words, honoring single and double quotes. */
function split(line: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  let quoteChar: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoteChar) {
      if (c === quoteChar) quoteChar = null;
      else if (quoteChar === '"' && c === "\\" && line[i + 1] === '"') {
        word = `${word ?? ""}"`;
        i++;
      } else word = (word ?? "") + c;
    } else if (c === '"' || c === "'") {
      quoteChar = c;
      word ??= "";
    } else if (/\s/.test(c)) {
      if (word !== null) words.push(word);
      word = null;
    } else {
      word = (word ?? "") + c;
    }
  }
  if (word !== null) words.push(word);
  return words;
}

/**
 * A typed line as a step; null when it's empty. Lines that use shell features run through a
 * shell. The previous step's `cwd` carries over, and an untouched line gives the previous step
 * back as it was.
 */
export function fromLine(line: string, previous?: Step): Step | null {
  const text = line.trim();
  if (!text) return null;
  if (previous && toLine(previous) === text) return previous;
  const cwd = previous?.cwd === undefined ? {} : { cwd: previous.cwd };
  if (SHELL_FEATURES.test(text)) return { command: text, args: [], shell: true, ...cwd };
  const [command, ...args] = split(text);
  if (command === undefined) return null;
  return { command, args, ...cwd };
}
