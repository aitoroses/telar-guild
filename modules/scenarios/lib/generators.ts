import * as fc from "fast-check";
import { scenario, type TelarScenarioV1 } from "telar/scenario";
import {
  bound,
  check,
  compile,
  contract,
  defineClass,
  installation,
  protocol,
  role,
  step,
  t,
  type TelarSpecV1,
} from "telar/spec";

export function checkGateReleaseSpec(options?: { readonly maxCycles?: number }): TelarSpecV1 {
  const version = t.string({ brand: "ReleaseVersion", nonEmpty: true });
  const releaseData = contract("release-data", { version });
  const ciInput = contract("ci-input", { version });
  const healthInput = contract("health-input", { version });
  const owner = role("owner", { view: "all" });
  const specChange = defineClass("spec-change", { authorized: [owner] });
  const ciGreen = check("release.ci-green", { input: ciInput });
  const healthOk = check("release.health-ok", { input: healthInput });
  const versionField = releaseData.fields.version;
  const reopenSteps =
    options?.maxCycles !== undefined
      ? [
          step("reopen-verification", {
            from: "verified",
            to: "boarded",
            needs: [ciGreen({ version: versionField })],
            bound: bound({ max: options.maxCycles, onLimit: owner }),
            optional: true,
          }),
        ]
      : [];
  const release = protocol("release", {
    states: ["boarded", "verified", "released"],
    start: "boarded",
    final: ["released"],
    data: releaseData,
    steps: [
      step("verify-ci", {
        from: "boarded",
        to: "verified",
        needs: [ciGreen({ version: versionField })],
      }),
      step("verify-health", {
        from: "verified",
        to: "released",
        needs: [healthOk({ version: versionField })],
      }),
      ...reopenSteps,
    ],
  });
  return compile(
    installation({
      name: options?.maxCycles !== undefined ? "bounded-check-release" : "check-gated-release",
      governedBy: specChange,
      roles: [owner],
      classes: [specChange],
      root: release,
      protocols: [release],
      roster: {
        seating: { owner: { provider: "provider-a", model: "model-v1", effort: "medium" } },
        caps: { "account-a": 0.9 },
        grants: {},
      },
    }),
  );
}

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

export function buildGeneratedReleaseScenario(variant: ReleaseScenarioVariant): TelarScenarioV1 {
  if (variant.version.length === 0 || variant.ignoredVersion.length === 0) {
    throw new Error("ReleaseScenarioVariant requires non-empty version and ignoredVersion");
  }
  if (variant.ignoredVersion === variant.version) {
    throw new Error("ReleaseScenarioVariant requires distinct version and ignoredVersion");
  }
  if (!Number.isSafeInteger(variant.advanceMs) || variant.advanceMs < 0) {
    throw new Error("ReleaseScenarioVariant requires non-negative integer advanceMs");
  }
  if (variant.version.startsWith("$")) {
    throw new Error(
      "ReleaseScenarioVariant forbids $-prefixed version (steps[0].expect.data.$r1.version)",
    );
  }
  if (variant.ignoredVersion.startsWith("$")) {
    throw new Error("ReleaseScenarioVariant forbids $-prefixed ignoredVersion");
  }
  const b = scenario({
    id: `t3/gen/${variant.suffix}`,
    title: `generated check-gated release ${variant.version}`,
    spec: checkGateReleaseSpec(),
    world: { clockStart: "2026-01-01T00:00:00Z" },
  })
    .open(
      "$r1",
      { protocol: "release", data: { version: variant.version } },
      {
        expect: {
          result: { ok: true },
          states: { $r1: "boarded" },
          phases: { $r1: "open" },
          data: { $r1: { version: variant.version } },
          world: {
            awaitedChecks: [{ check: "release.ci-green", args: { version: variant.version } }],
          },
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
        expect: {
          states: { $r1: "boarded" },
          trail: { absent: [{ kind: "check-observed", case: "$r1" }] },
        },
      },
    )
    .clock({ advanceMs: variant.advanceMs })
    .worldEvent(
      { kind: "check", check: "release.ci-green", args: { version: variant.version }, ok: true },
      {
        expect: {
          states: { $r1: "verified" },
          world: {
            awaitedChecks: [{ check: "release.health-ok", args: { version: variant.version } }],
          },
        },
      },
    )
    .worldEvent(
      { kind: "check", check: "release.health-ok", args: { version: variant.version }, ok: true },
      {
        expect: {
          states: { $r1: "released" },
          phases: { $r1: "closed" },
          world: { awaitedChecks: [] },
        },
      },
    );
  if (variant.cancelSecond) {
    return b
      .open(
        "$r2",
        { protocol: "release", data: { version: variant.ignoredVersion } },
        { expect: { states: { $r2: "boarded" }, phases: { $r2: "open" } } },
      )
      .cancel(
        { case: "$r2", reason: "generated cancel" },
        {
          expect: {
            result: { ok: true },
            states: { $r2: "boarded" },
            phases: { $r2: "cancelled" },
          },
        },
      )
      .build();
  }
  return b.build();
}

export const checkGatedReleaseScenarioArb: fc.Arbitrary<TelarScenarioV1> =
  releaseScenarioVariantArb.map(buildGeneratedReleaseScenario);
