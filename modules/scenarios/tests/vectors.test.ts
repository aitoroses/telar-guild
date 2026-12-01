import { readFileSync } from "node:fs";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import { checkGateReleaseSpec } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const SpecVectorsSchema = Schema.Struct({
  hashVectors: Schema.Array(
    Schema.Struct({ name: Schema.String, spec: Schema.Record(Schema.String, Schema.Unknown) }),
  ),
});
const decodeSpecVectors = Schema.decodeUnknownSync(SpecVectorsSchema);

describe("pinned telar t2-spec-vectors.json parity (F3/F10)", () => {
  it("builds the check-gate release spec telar hashes as its base vector", () => {
    const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
    const vectors = decodeSpecVectors(
      JSON.parse(readFileSync(path.join(designDir, "examples", "t2-spec-vectors.json"), "utf8")),
    );
    const base = vectors.hashVectors.find((v) => v.name === "base");
    expect(base).toBeDefined();
    expect(checkGateReleaseSpec()).toEqual(base?.spec);
  });
});
