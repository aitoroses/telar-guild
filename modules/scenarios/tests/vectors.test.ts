import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { canonicalJcs, resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import { checkGateReleaseSpec } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const SpecVectorsSchema = Schema.Struct({
  jcsByteVectors: Schema.Array(
    Schema.Union([
      Schema.Struct({
        name: Schema.String,
        input: Schema.Unknown,
        expectedCanonical: Schema.String,
      }),
      Schema.Struct({
        name: Schema.String,
        rawJson: Schema.String,
        expectedCanonical: Schema.String,
      }),
    ]),
  ),
  hashVectors: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      spec: Schema.Record(Schema.String, Schema.Unknown),
      expected: Schema.Struct({
        casesHash: Schema.String,
        rosterHash: Schema.String,
        specHash: Schema.String,
      }),
    }),
  ),
});
const decodeSpecVectors = Schema.decodeUnknownSync(SpecVectorsSchema);
const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

describe("pinned telar t2-spec-vectors.json parity (F3/F10)", () => {
  it("matches every published jcsByteVector and hashVector in the pinned telar checkout", () => {
    const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
    const vectors = decodeSpecVectors(
      JSON.parse(readFileSync(path.join(designDir, "examples", "t2-spec-vectors.json"), "utf8")),
    );
    expect(vectors.jcsByteVectors.length).toBeGreaterThanOrEqual(3);
    expect(vectors.hashVectors.length).toBeGreaterThanOrEqual(7);
    for (const vec of vectors.jcsByteVectors) {
      const value: unknown = "rawJson" in vec ? JSON.parse(vec.rawJson) : vec.input;
      expect(canonicalJcs(value), vec.name).toBe(vec.expectedCanonical);
    }
    for (const vec of vectors.hashVectors) {
      const { roster, ...casesPart } = vec.spec;
      expect(
        {
          casesHash: sha256Hex(canonicalJcs(casesPart)),
          rosterHash: sha256Hex(canonicalJcs(roster)),
          specHash: sha256Hex(canonicalJcs(vec.spec)),
        },
        vec.name,
      ).toEqual(vec.expected);
    }
    const baseVec = vectors.hashVectors.find((v) => v.name === "base");
    const baseSpec = checkGateReleaseSpec();
    const { roster: baseRoster, ...baseCasesPart } = baseSpec;
    expect({
      casesHash: sha256Hex(canonicalJcs(baseCasesPart)),
      rosterHash: sha256Hex(canonicalJcs(baseRoster)),
      specHash: sha256Hex(canonicalJcs(baseSpec)),
    }).toEqual(baseVec?.expected);
  });
});
