import { describe, expect, it } from "vitest";
import { explain } from "./git-cli.js";
import {
  isCloneUrl,
  parseBranches,
  parseLog,
  parseStashes,
  parseStatus,
  parseTags,
} from "./git-parse.js";
import { redactUrl } from "./git.service.js";

describe("git output", () => {
  it("reads porcelain v2 status: branch, renames, conflicts and untracked files", () => {
    const out = [
      "# branch.oid 1234567890abcdef",
      "# branch.head main",
      "# branch.upstream origin/main",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 aaa bbb src/app file.ts",
      "1 A. N... 000000 100644 100644 000 ccc new.ts",
      "2 R. N... 100644 100644 100644 ddd eee R100 renamed.ts",
      "old name.ts",
      "u UU N... 100644 100644 100644 100644 a b c both.ts",
      "? notes/",
      "",
    ].join("\0");
    expect(parseStatus(out)).toEqual({
      branch: "main",
      head: "1234567",
      upstream: "origin/main",
      ahead: 2,
      behind: 1,
      files: [
        { path: "both.ts", staged: null, unstaged: "modified", conflicted: true },
        { path: "new.ts", staged: "added", unstaged: null, conflicted: false },
        { path: "notes/", staged: null, unstaged: "untracked", conflicted: false },
        {
          path: "renamed.ts",
          from: "old name.ts",
          staged: "renamed",
          unstaged: null,
          conflicted: false,
        },
        { path: "src/app file.ts", staged: null, unstaged: "modified", conflicted: false },
      ],
    });
    expect(parseStatus("# branch.oid (initial)\0# branch.head (detached)\0")).toMatchObject({
      head: null,
      branch: null,
    });
  });

  it("reads log and branch listings", () => {
    const log = parseLog(
      "\nabc123\x1fabc\x1fAda\x1fada@example.com\x1f1700000000\x1fHEAD -> main, origin/main\x1fFix | things\x1e",
    );
    expect(log).toEqual([
      {
        hash: "abc123",
        short: "abc",
        author: "Ada",
        email: "ada@example.com",
        at: 1_700_000_000_000,
        refs: ["HEAD -> main", "origin/main"],
        subject: "Fix | things",
      },
    ]);
    const branches = parseBranches(
      "main\x1forigin/main\x1fahead 1, behind 2\x1f1700000000\x1f*\nwip\x1f\x1f\x1f1700000001\x1f \n",
      "origin/HEAD\norigin/main\norigin/wip\norigin\n",
    );
    expect(branches).toEqual({
      current: "main",
      local: [
        { name: "main", upstream: "origin/main", ahead: 1, behind: 2, at: 1_700_000_000_000 },
        { name: "wip", upstream: null, ahead: 0, behind: 0, at: 1_700_000_001_000 },
      ],
      remote: ["origin/main", "origin/wip"],
    });
  });

  it("accepts network clone URLs only, and hides credentials in them", () => {
    for (const url of [
      "https://github.com/a/b.git",
      "ssh://git@host:22/a/b",
      "git@github.com:a/b.git",
      "git://host/a",
    ]) {
      expect(isCloneUrl(url), url).toBe(true);
    }
    for (const url of ["/tmp/repo", "file:///tmp/repo", "ext::sh -c x", "-u@x:y", "C:\\repo", ""]) {
      expect(isCloneUrl(url), url).toBe(false);
    }
    expect(redactUrl("https://user:token@github.com/a/b.git")).toBe("https://github.com/a/b.git");
    expect(redactUrl("git@github.com:a/b.git")).toBe("git@github.com:a/b.git");
  });

  it("explains sign-in and identity problems plainly", () => {
    expect(
      explain("fatal: could not read Username for 'https://github.com': terminal prompts disabled"),
    ).toMatch(/^Git couldn't sign in to the remote/);
    expect(
      explain("*** Please tell me who you are.\n\nfatal: unable to auto-detect email address"),
    ).toBe("Git needs your name and email for commits.");
    expect(explain("error: pathspec 'x' did not match\nhint: try this")).toBe(
      "pathspec 'x' did not match",
    );
  });

  it("reads the stash list: given messages, Git's own, and a detached HEAD", () => {
    const h1 = "a".repeat(40);
    const h2 = "b".repeat(40);
    const h3 = "c".repeat(40);
    const out = [
      `${h1}\x1fstash@{0}\x1f1700000100\x1fOn main: try: a thing\x1e`,
      `\n${h2}\x1fstash@{1}\x1f1700000000\x1fWIP on feature/x: 1234567 Add login\x1e`,
      `\n${h3}\x1fstash@{2}\x1f1699999999\x1fOn (no branch): half done\x1e`,
    ].join("");
    expect(parseStashes(out)).toEqual([
      { hash: h1, index: 0, message: "try: a thing", branch: "main", at: 1700000100000 },
      {
        hash: h2,
        index: 1,
        message: "WIP on feature/x: 1234567 Add login",
        branch: "feature/x",
        at: 1700000000000,
      },
      { hash: h3, index: 2, message: "half done", branch: null, at: 1699999999000 },
    ]);
    expect(parseStashes("")).toEqual([]);
  });

  it("reads tags: lightweight ones point at the commit, annotated ones carry a message", () => {
    const commit = "1".repeat(40);
    const tagObject = "2".repeat(40);
    const out = [
      `v1\x1fcommit\x1f${commit}\x1f\x1f1700000000\x1f\x1f\x1fFirst release\x1fFirst release\n\x1e`,
      `\nv2\x1ftag\x1f${tagObject}\x1f${commit}\x1f1700000500\x1fDev Person\x1fFirst release\x1fv2\x1fRelease 2\n\nNotes here\n\x1e`,
    ].join("");
    expect(parseTags(out)).toEqual([
      {
        name: "v1",
        hash: commit,
        short: "1111111",
        subject: "First release",
        annotated: false,
        message: null,
        tagger: null,
        at: 1700000000000,
      },
      {
        name: "v2",
        hash: commit,
        short: "1111111",
        subject: "First release",
        annotated: true,
        message: "Release 2\n\nNotes here",
        tagger: "Dev Person",
        at: 1700000500000,
      },
    ]);
  });
});
