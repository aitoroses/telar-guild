import { readFileSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  AskBriefMessageKind,
  BoundResolutionSchema,
  StdBriefSchema,
  decodeStdBrief,
} from "../../messages/index.ts";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const FixtureCaseSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  payload: Schema.Unknown,
});
const ParityFixtureSchema = Schema.Struct({
  valid: Schema.Array(FixtureCaseSchema),
  invalid: Schema.Array(FixtureCaseSchema),
});

function loadPinnedParityFixture(file: string): typeof ParityFixtureSchema.Type {
  const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
  const raw: unknown = JSON.parse(readFileSync(path.join(designDir, "examples", file), "utf8"));
  return Schema.decodeUnknownSync(ParityFixtureSchema)(raw);
}

describe("pinned telar message parity fixtures", () => {
  it("matches every valid and invalid case in pinned std-brief-parity.json", () => {
    const fixture = loadPinnedParityFixture("std-brief-parity.json");
    expect(fixture.valid.length).toBeGreaterThanOrEqual(2);
    expect(fixture.invalid.length).toBeGreaterThanOrEqual(4);
    for (const c of fixture.valid) {
      const res = decodeStdBrief(c.payload);
      expect(Result.isSuccess(res), `expected valid brief ${c.name}`).toBe(true);
    }
    for (const c of fixture.invalid) {
      const res = decodeStdBrief(c.payload);
      expect(Result.isFailure(res), `expected invalid brief ${c.name}`).toBe(true);
    }
    const brief = Schema.decodeUnknownSync(StdBriefSchema)(fixture.valid[0]?.payload, {
      onExcessProperty: "error",
    });
    const rendered = AskBriefMessageKind.template.render({ brief });
    expect(rendered.startsWith("Brief: {")).toBe(true);
  });

  it("matches every valid and invalid case in pinned bound-resolution-parity.json", () => {
    const fixture = loadPinnedParityFixture("bound-resolution-parity.json");
    const decodeBound = Schema.decodeUnknownResult(BoundResolutionSchema);
    expect(fixture.valid.length).toBeGreaterThanOrEqual(2);
    expect(fixture.invalid.length).toBeGreaterThanOrEqual(5);
    for (const c of fixture.valid) {
      const res = decodeBound(c.payload, { onExcessProperty: "error" });
      expect(Result.isSuccess(res), `expected valid bound resolution ${c.name}`).toBe(true);
    }
    for (const c of fixture.invalid) {
      const res = decodeBound(c.payload, { onExcessProperty: "error" });
      expect(Result.isFailure(res), `expected invalid bound resolution ${c.name}`).toBe(true);
    }
  });
});
