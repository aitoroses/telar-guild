import * as fc from "fast-check";
import { scenario } from "./builder.ts";
import { checkGateReleaseSpec } from "./templates.ts";
import { nonNegativeInt, scenarioId, type ScenarioV1 } from "./types.ts";

export interface ReleaseScenarioVariant {
  readonly suffix: string;
  readonly version: string;
  readonly ignoredVersion: string;
  readonly advanceMs: number;
  readonly cancelSecond: boolean;
}

const semverArb: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 0, max: 9 }),
    fc.integer({ min: 0, max: 20 }),
    fc.integer({ min: 0, max: 50 }),
  )
  .map(([major, minor, patch]) => `${major}.${minor}.${patch}`);

export const releaseScenarioVariantArb: fc.Arbitrary<ReleaseScenarioVariant> = fc
  .record({
    suffix: fc.stringMatching(/^[a-z0-9]{4,10}$/),
    version: semverArb,
    ignoredVersion: semverArb,
    advanceMs: fc.integer({ min: 0, max: 600_000 }),
    cancelSecond: fc.boolean(),
  })
  .filter((variant) => variant.ignoredVersion !== variant.version);

export function buildGeneratedReleaseScenario(variant: ReleaseScenarioVariant): ScenarioV1 {
  if (variant.version.length === 0 || variant.ignoredVersion.length === 0) {
    throw new Error("ReleaseScenarioVariant requires non-empty version and ignoredVersion");
  }
  if (variant.ignoredVersion === variant.version) {
    throw new Error("ReleaseScenarioVariant requires distinct version and ignoredVersion");
  }
  if (variant.ignoredVersion.startsWith("$")) {
    throw new Error("ReleaseScenarioVariant forbids $-prefixed ignoredVersion");
  }
  const advanceMs = nonNegativeInt(variant.advanceMs);
  const b = scenario({
    id: scenarioId(`t3/gen/${variant.suffix}`),
    title: `generated check-gated release ${variant.version}`,
    spec: checkGateReleaseSpec(),
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$r1",
      { protocol: "release", data: { version: variant.version } },
      {
        result: { ok: true },
        states: { $r1: "boarded" },
        phases: { $r1: "open" },
        data: { $r1: { version: variant.version } },
        world: {
          awaitedChecks: [{ check: "release.ci-green", args: { version: variant.version } }],
        },
      },
    )
    .worldEvent(
      {
        kind: "check",
        check: "release.ci-green",
        args: { version: variant.ignoredVersion },
        ok: true,
      },
      {
        states: { $r1: "boarded" },
        trail: { absent: [{ kind: "check-observed", case: "$r1" }] },
      },
    )
    .clock({ advanceMs })
    .worldEvent(
      { kind: "check", check: "release.ci-green", args: { version: variant.version }, ok: true },
      {
        states: { $r1: "verified" },
        world: {
          awaitedChecks: [{ check: "release.health-ok", args: { version: variant.version } }],
        },
      },
    )
    .worldEvent(
      { kind: "check", check: "release.health-ok", args: { version: variant.version }, ok: true },
      { states: { $r1: "released" }, phases: { $r1: "closed" }, world: { awaitedChecks: [] } },
    );
  if (variant.cancelSecond) {
    return b
      .open(
        "$r2",
        { protocol: "release", data: { version: variant.ignoredVersion } },
        { states: { $r2: "boarded" }, phases: { $r2: "open" } },
      )
      .cancel(
        { case: "$r2", reason: "generated cancel" },
        { result: { ok: true }, states: { $r2: "boarded" }, phases: { $r2: "cancelled" } },
      )
      .build();
  }
  return b.build();
}

export const checkGatedReleaseScenarioArb: fc.Arbitrary<ScenarioV1> = releaseScenarioVariantArb.map(
  buildGeneratedReleaseScenario,
);
