import { describe, expect, it } from "vitest";
import { RunnerError } from "telar/spec";
import { parseBbShow } from "../index.ts";

import { mkShowReply, showReply } from "./bb-usage-fixtures.ts";

describe("bb-cli: parseBbShow workspacePath", () => {
  it("extracts environment.path across working, idle, and ended states and preserves errors", () => {
    expect(showReply({ status: "active" }, "/srv/w1")).toEqual({
      id: "thr_1",
      state: "working",
      providerId: "acp-gpt6",
      updatedAt: 1_796_042_070_939,
      workspacePath: "/srv/w1",
    });
    for (const [thread, state, ws] of [
      [{ status: "idle" }, "idle", "/srv/w2"],
      [{ status: "error" }, "idle", "/srv/w3"],
      [{ status: "idle", archivedAt: 123 }, "ended", "/srv/w4"],
    ] as const)
      expect(showReply(thread, ws)).toMatchObject({ state, workspacePath: ws });
    expect([undefined, ""].map((p) => showReply({ status: "idle" }, p).workspacePath)).toEqual([
      undefined,
      undefined,
    ]);
    for (const [raw, err] of [
      ["{bad", /^bb thread show returned invalid JSON:/],
      ["[]", "bb thread show did not return a JSON object"],
      [
        mkShowReply({ status: "mystery" }, "/srv/ws"),
        "bb thread show returned unexpected status: mystery",
      ],
    ] as const) {
      expect(() => parseBbShow(raw, "fb")).toThrowError(RunnerError);
      expect(() => parseBbShow(raw, "fb")).toThrowError(err);
    }
  });
});
