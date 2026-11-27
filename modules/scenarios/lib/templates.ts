import {
  boundDecl,
  checkDecl,
  checkId,
  checkNeed,
  classDecl,
  className,
  defineSpec,
  fieldArg,
  finiteNumber,
  positiveInt,
  protocolDecl,
  protocolName,
  roleName,
  rosterDecl,
  schemaName,
  seatBinding,
  specName,
  stateName,
  stepDecl,
  stepName,
  stringSchema,
  structSchema,
  viewPolicy,
  type TelarSpecV1,
} from "../../protocols/index.ts";
import { scenario } from "./builder.ts";
import type { ScenarioId, ScenarioV1, StoryId } from "./types.ts";

export interface CheckGateTemplateParams {
  readonly id: ScenarioId;
  readonly title: string;
  readonly stories?: readonly StoryId[];
  readonly spec: string | TelarSpecV1;
  readonly protocol: string;
  readonly openData: Readonly<Record<string, unknown>>;
  readonly startState: string;
  readonly checks: readonly {
    readonly check: string;
    readonly args: Readonly<Record<string, unknown>>;
    readonly nextState: string;
    readonly advanceMs?: number;
  }[];
  readonly finalState: string;
  readonly clockStart?: string;
}

export function checkGateHappyPath(params: CheckGateTemplateParams): ScenarioV1 {
  let b = scenario({
    id: params.id,
    title: params.title,
    ...(params.stories !== undefined ? { stories: params.stories } : {}),
    spec: params.spec,
  })
    .world({ clockStart: params.clockStart ?? "2026-01-01T00:00:00Z" })
    .open(
      "$c1",
      { protocol: params.protocol, data: params.openData },
      {
        result: { ok: true },
        states: { $c1: params.startState },
        phases: { $c1: "open" },
        data: { $c1: params.openData },
      },
    );
  for (const [index, step] of params.checks.entries()) {
    if (step.advanceMs !== undefined) {
      b = b.clock({ advanceMs: step.advanceMs });
    }
    const isFinal = index === params.checks.length - 1;
    b = b.worldEvent(
      { kind: "check", check: step.check, args: step.args, ok: true },
      {
        states: { $c1: step.nextState },
        ...(isFinal ? { phases: { $c1: "closed" }, world: { awaitedChecks: [] } } : {}),
      },
    );
  }
  return (params.checks.length === 0 ? b.cancel({ case: "$c1", reason: "no checks" }) : b).build();
}

export interface RefusalTemplateParams {
  readonly id: ScenarioId;
  readonly title: string;
  readonly stories?: readonly StoryId[];
  readonly spec: string | TelarSpecV1;
  readonly protocol: string;
  readonly invalidData: Readonly<Record<string, unknown>>;
  readonly expectedCode: string;
  readonly reasonContains?: string;
  readonly validData: Readonly<Record<string, unknown>>;
  readonly startState: string;
}

export function refusalPreservesState(params: RefusalTemplateParams): ScenarioV1 {
  return scenario({
    id: params.id,
    title: params.title,
    ...(params.stories !== undefined ? { stories: params.stories } : {}),
    spec: params.spec,
  })
    .openUnbound(
      { protocol: params.protocol, data: params.invalidData },
      {
        result: {
          ok: false,
          code: params.expectedCode,
          ...(params.reasonContains !== undefined ? { reasonContains: params.reasonContains } : {}),
        },
        trail: { absent: [{ kind: "case-opened" }] },
      },
    )
    .open(
      "$c1",
      { protocol: params.protocol, data: params.validData },
      { result: { ok: true }, states: { $c1: params.startState }, phases: { $c1: "open" } },
    )
    .cancel(
      { case: "$c1", reason: "template refusal cleanup" },
      { result: { ok: true }, phases: { $c1: "cancelled" } },
    )
    .build();
}

export interface BoundedLoopTemplateParams {
  readonly id: ScenarioId;
  readonly title: string;
  readonly stories?: readonly StoryId[];
  readonly maxCycles: number;
  readonly version: string;
}

export function checkGateReleaseSpec(options?: { readonly maxCycles?: number }): TelarSpecV1 {
  const versionField = structSchema({
    version: { schema: stringSchema({ brand: "ReleaseVersion", nonEmpty: true }) },
  });
  const [owner, boarded, verified, released] = [
    roleName("owner"),
    stateName("boarded"),
    stateName("verified"),
    stateName("released"),
  ];
  const [ciGreen, healthOk] = [checkId("release.ci-green"), checkId("release.health-ok")];
  const versionArgs = { version: fieldArg("version") };
  const reopenSteps =
    options?.maxCycles !== undefined
      ? [
          stepDecl({
            name: stepName("reopen-verification"),
            from: verified,
            to: boarded,
            needs: [checkNeed(ciGreen, versionArgs)],
            bound: boundDecl({ max: positiveInt(options.maxCycles), onLimit: owner }),
            optional: true,
          }),
        ]
      : [];
  return defineSpec({
    name: specName(
      options?.maxCycles !== undefined ? "bounded-check-release" : "check-gated-release",
    ),
    governedBy: className("spec-change"),
    schemas: {
      "release-data": versionField,
      "ci-input": versionField,
      "health-input": versionField,
    },
    classes: { "spec-change": classDecl({ authorizedRoles: [owner] }) },
    roles: { owner: viewPolicy("all") },
    checks: {
      "release.ci-green": checkDecl(schemaName("ci-input")),
      "release.health-ok": checkDecl(schemaName("health-input")),
    },
    root: protocolName("release"),
    protocols: {
      release: protocolDecl({
        states: [boarded, verified, released],
        start: boarded,
        final: [released],
        data: schemaName("release-data"),
        steps: [
          stepDecl({
            name: stepName("verify-ci"),
            from: boarded,
            to: verified,
            needs: [checkNeed(ciGreen, versionArgs)],
          }),
          stepDecl({
            name: stepName("verify-health"),
            from: verified,
            to: released,
            needs: [checkNeed(healthOk, versionArgs)],
          }),
          ...reopenSteps,
        ],
      }),
    },
    roster: rosterDecl({
      seating: {
        owner: seatBinding({ provider: "provider-a", model: "model-v1", effort: "medium" }),
      },
      caps: { "account-a": finiteNumber(0.9) },
    }),
  });
}

export function boundedLoopSpec(maxCycles: number): TelarSpecV1 {
  return checkGateReleaseSpec({ maxCycles });
}

export function boundedLoop(params: BoundedLoopTemplateParams): ScenarioV1 {
  return checkGateHappyPath({
    id: params.id,
    title: params.title,
    ...(params.stories !== undefined ? { stories: params.stories } : {}),
    spec: boundedLoopSpec(params.maxCycles),
    protocol: "release",
    openData: { version: params.version },
    startState: "boarded",
    checks: [
      { check: "release.ci-green", args: { version: params.version }, nextState: "verified" },
      { check: "release.health-ok", args: { version: params.version }, nextState: "released" },
    ],
    finalState: "released",
  });
}
