import * as fc from "fast-check";
import { scenario } from "./builder.ts";
import { boundedLoopSpec } from "./templates.ts";
import { scenarioId, type ScenarioV1 } from "./types.ts";

export interface ReleaseScenarioVariant {
  readonly suffix: string;
  readonly version: string;
  readonly ignoredVersion: string;
  readonly maxCycles: number;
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
    maxCycles: fc.integer({ min: 1, max: 50 }),
    advanceMs: fc.integer({ min: 0, max: 600_000 }),
    cancelSecond: fc.boolean(),
  })
  .filter((variant) => variant.ignoredVersion !== variant.version);

export function buildGeneratedReleaseScenario(variant: ReleaseScenarioVariant): ScenarioV1 {
  let b = scenario({
    id: scenarioId(`t3/gen/${variant.suffix}`),
    title: `generated check-gated release ${variant.version}`,
    spec: boundedLoopSpec(variant.maxCycles),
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
    .clock({ advanceMs: variant.advanceMs })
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
    const second = b
      .open(
        "$r2",
        { protocol: "release", data: { version: variant.ignoredVersion } },
        { states: { $r2: "boarded" }, phases: { $r2: "open" } },
      )
      .cancel(
        { case: "$r2", reason: "generated cancel" },
        { result: { ok: true }, states: { $r2: "boarded" }, phases: { $r2: "cancelled" } },
      );
    return second.build();
  }
  return b.build();
}

export const checkGatedReleaseScenarioArb: fc.Arbitrary<ScenarioV1> = releaseScenarioVariantArb.map(
  buildGeneratedReleaseScenario,
);
