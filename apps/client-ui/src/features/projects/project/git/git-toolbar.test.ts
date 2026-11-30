import { describe, expect, it } from "vitest";
import { blockingFiles } from "./git-toolbar";

describe("blockingFiles", () => {
  it("reads the files a switch would overwrite, indented or not", () => {
    const daemon =
      "Your local changes to the following files would be overwritten by checkout:\nserver.js\nsrc/a.js\nPlease commit your changes or stash them before you switch branches.\nAborting";
    expect(blockingFiles(daemon)).toEqual(["server.js", "src/a.js"]);
    expect(blockingFiles(daemon.replace(/\n(server|src)/g, "\n\t$1"))).toEqual([
      "server.js",
      "src/a.js",
    ]);
  });
  it("is empty for other errors", () => {
    expect(blockingFiles("invalid reference: nope")).toEqual([]);
  });
});
