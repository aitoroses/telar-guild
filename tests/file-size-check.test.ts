import { describe, expect, it } from "vitest";
import { checkFileSizes, parseBaseline } from "../lint/check-file-size.ts";

describe("lint/check-file-size", () => {
  const base = parseBaseline({
    maxLines: 1000,
    ceilings: {
      "modules/world/tests/big.test.ts": 1500,
    },
  });

  it("passes when all files are within the limit or exact grandfathered ceiling", () => {
    expect(
      checkFileSizes({
        files: {
          "tests/small.test.ts": 400,
          "tests/at-limit.test.ts": 1000,
          "modules/world/tests/big.test.ts": 1500,
        },
        baseline: base,
        previousBaseline: base,
      }),
    ).toEqual([]);
  });

  it("refuses any new file over 1000 lines and any grandfathered file growing past its ceiling", () => {
    const findings = checkFileSizes({
      files: {
        "tests/new-monolith.test.ts": 1001,
        "modules/world/tests/big.test.ts": 1505,
      },
      baseline: base,
    });
    expect(findings.map((f) => f.file)).toEqual([
      "modules/world/tests/big.test.ts",
      "tests/new-monolith.test.ts",
    ]);
    expect(findings[0]?.message).toContain("grew to 1505 lines");
    expect(findings[1]?.message).toContain("1001 lines exceeds limit 1000");
  });

  it("requires lowering or removing a grandfathered ceiling when a file shrinks or is deleted", () => {
    const shrunk = checkFileSizes({
      files: { "modules/world/tests/big.test.ts": 1200 },
      baseline: base,
    });
    expect(shrunk[0]?.message).toContain("Lower its ceiling");

    const underLimit = checkFileSizes({
      files: { "modules/world/tests/big.test.ts": 900 },
      baseline: base,
    });
    expect(underLimit[0]?.message).toContain("Remove it from");

    const deleted = checkFileSizes({
      files: {},
      baseline: base,
    });
    expect(deleted[0]?.message).toContain("no longer exists");
  });

  it("refuses adding entries or raising ceilings compared with previousBaseline", () => {
    const grown = parseBaseline({
      maxLines: 1000,
      ceilings: {
        "modules/world/tests/big.test.ts": 1600,
        "tests/extra.test.ts": 1100,
      },
    });
    const findings = checkFileSizes({
      files: {
        "modules/world/tests/big.test.ts": 1600,
        "tests/extra.test.ts": 1100,
      },
      baseline: grown,
      previousBaseline: base,
    });
    expect(findings).toHaveLength(2);
    expect(findings[0]?.message).toContain("grew from 1500 to 1600");
    expect(findings[1]?.message).toContain("added tests/extra.test.ts");
  });
});
