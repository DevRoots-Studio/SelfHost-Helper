export interface DiffRow {
  kind: "hunk" | "add" | "del" | "ctx" | "meta";
  /** Line number on the old side (deleted and unchanged lines). */
  old?: number;
  /** Line number on the new side (added and unchanged lines). */
  new?: number;
  text: string;
}

/** A unified diff, as rows to show: hunk headers, added, removed and unchanged lines. */
export function parseDiff(diff: string): DiffRow[] {
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      rows.push({ kind: "hunk", text: hunk[3]!.trim() });
    } else if (!inHunk) {
      // diff --git, index, ---, +++: who and what, shown only for unusual cases.
      if (/^(new|deleted) file mode|^rename (from|to)|^Binary files|^new folder/.test(line)) {
        rows.push({ kind: "meta", text: line });
      } else if (line.startsWith("+") && !line.startsWith("+++")) {
        rows.push({ kind: "add", text: line.slice(1) });
      }
    } else if (line.startsWith("+")) {
      rows.push({ kind: "add", new: newLine++, text: line.slice(1) });
    } else if (line.startsWith("-")) {
      rows.push({ kind: "del", old: oldLine++, text: line.slice(1) });
    } else if (line.startsWith(" ")) {
      rows.push({ kind: "ctx", old: oldLine++, new: newLine++, text: line.slice(1) });
    } else if (line.startsWith("\\")) {
      rows.push({ kind: "meta", text: line.slice(2) });
    } else if (line.startsWith("diff ")) {
      inHunk = false;
    }
  }
  return rows;
}

/** Added and removed line counts. */
export function diffStats(rows: readonly DiffRow[]) {
  return {
    added: rows.filter((r) => r.kind === "add").length,
    removed: rows.filter((r) => r.kind === "del").length,
  };
}
