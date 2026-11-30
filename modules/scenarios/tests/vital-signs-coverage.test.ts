import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { call } from "../../../installation/installation.mjs";
import { VITAL_SIGN_CATALOG } from "../../queries/index.ts";

const decodeTests = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      proofs: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({ rows: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) }),
        ),
      ),
    }),
  ),
);

describe("vital-sign coverage", () => {
  it("gives every ready catalog measure rows in some scenario trail proof, and the rest are n/a", () => {
    const reply = call({
      type: "call",
      id: "t",
      point: "install:test",
      args: { config: { name: "guild" } },
    });
    if (reply.type !== "answer") throw new Error(reply.message);
    const proved = new Set(
      decodeTests(reply.value).flatMap(({ proofs }) =>
        (proofs ?? []).flatMap(({ rows }) => rows.map((row) => row["measure"])),
      ),
    );
    const unproved = VITAL_SIGN_CATALOG.filter((e) => e.ready && !proved.has(e.name));
    expect(unproved.map((e) => e.name)).toEqual([]);
    expect(VITAL_SIGN_CATALOG.filter((e) => !e.ready).map((e) => e.name)).toEqual([
      "escaped-defects",
      "measures-regressed",
      "distance-to-ideal",
    ]);
  });
});
