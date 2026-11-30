import { describe, expect, it } from "vitest";
import { explain } from "./git-cli.js";
import { isCloneUrl, parseBranches, parseLog, parseStatus } from "./git-parse.js";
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
});
