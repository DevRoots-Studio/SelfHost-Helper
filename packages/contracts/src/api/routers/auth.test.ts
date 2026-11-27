import { describe, expect, it } from "vitest";
import { SetupCodeSchema } from "./auth.js";

describe("SetupCodeSchema", () => {
  it("normalises what people type", () => {
    expect(SetupCodeSchema.parse("  abcd-efgh-jkmn ")).toBe("ABCD-EFGH-JKMN");
  });

  it.each(["ABCD-EFGH", "ABCD-EFGH-JKMNP", "ABCI-EFGH-JKMN", "ABCD EFGH JKMN", ""])(
    "rejects %j",
    (code) => {
      expect(SetupCodeSchema.safeParse(code).success).toBe(false);
    },
  );
});
