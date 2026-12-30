import { describe, expect, it } from "vitest";
import { edgeSignal, isRejectedToken } from "./tunnel-log.js";

describe("cloudflared's log", () => {
  it("tells which connection came up or went down", () => {
    expect(
      edgeSignal(
        "2026-12-31T00:00:00Z INF Registered tunnel connection connIndex=2 connection=ab event=0 protocol=quic",
      ),
    ).toEqual({ kind: "up", index: "2" });
    expect(edgeSignal("INF Unregistered tunnel connection connIndex=1 event=0")).toEqual({
      kind: "down",
      index: "1",
    });
    expect(
      edgeSignal('WRN Connection terminated error="timeout: no recent activity" connIndex=0'),
    ).toEqual({ kind: "down", index: "0" });
    expect(edgeSignal("INF Retrying connection in up to 4s connIndex=3")).toEqual({
      kind: "down",
      index: "3",
    });
    expect(edgeSignal("INF Starting metrics server on 127.0.0.1:20241/metrics")).toBeUndefined();
  });

  it("knows a refused token from a network problem", () => {
    expect(isRejectedToken("Provided Tunnel token is not valid.")).toBe(true);
    expect(isRejectedToken('ERR error="Unauthorized: Invalid tunnel secret" connIndex=0')).toBe(
      true,
    );
    expect(isRejectedToken("ERR Failed to dial a quic connection error=timeout")).toBe(false);
  });
});
