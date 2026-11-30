import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { TRAIL_FACT_COLUMNS, TrailQueryError, defineQuery } from "../../queries/index.ts";
import {
  GENERATED_SCENARIO_PACKS,
  ScenarioConfigError,
  ScenarioTrailError,
  resolvePinnedTelarBin,
  runScenarioWithTrail,
  scenarioId,
  storyId,
  storyScenario,
} from "../index.ts";

const bin = resolvePinnedTelarBin();

const tableInfoQuery = defineQuery({
  name: "facts-table-info",
  version: 1,
  row: Schema.Struct({ name: Schema.NonEmptyString }),
  sql: "SELECT name FROM pragma_table_info('facts') ORDER BY cid",
});

const allFactColumnsQuery = defineQuery({
  name: "all-fact-columns",
  version: 1,
  row: Schema.Struct({
    seq: Schema.Int,
    id: Schema.NonEmptyString,
    batch_id: Schema.NonEmptyString,
    at_ms: Schema.Int,
    case_id: Schema.NullOr(Schema.NonEmptyString),
    spec_version: Schema.NonEmptyString,
    source: Schema.NonEmptyString,
    ref: Schema.NullOr(Schema.String),
    method: Schema.NonEmptyString,
    kind: Schema.NonEmptyString,
    payload: Schema.NonEmptyString,
  }),
  sql: "SELECT seq, id, batch_id, at_ms, case_id, spec_version, source, ref, method, kind, payload FROM facts ORDER BY seq ASC",
});

const mismatchedSchemaQuery = defineQuery({
  name: "mismatched-kind-type",
  version: 1,
  row: Schema.Struct({ kind: Schema.Int }),
  sql: "SELECT kind FROM facts LIMIT 1",
});

describe("runScenarioWithTrail over pinned telar", () => {
  it("runs a real tracer scenario, verifies TRAIL_FACT_COLUMNS against the written trail, and decodes all columns", () => {
    const tracerScenario = GENERATED_SCENARIO_PACKS[0]?.build()[0]?.scenario;
    expect(tracerScenario).toBeDefined();
    if (tracerScenario === undefined) return;

    const result = runScenarioWithTrail(
      tracerScenario,
      (trail) => {
        const columns = tableInfoQuery.run(trail).map((r) => r.name);
        const facts = allFactColumnsQuery.run(trail);
        return { columns, facts };
      },
      { bin },
    );

    for (const col of TRAIL_FACT_COLUMNS) {
      expect(result.columns).toContain(col);
    }
    expect(result.facts.length).toBeGreaterThan(0);
    expect(result.facts.some((f) => f.kind === "case-opened")).toBe(true);
    expect(result.facts.some((f) => f.kind === "seat-bound")).toBe(true);
    expect(result.facts.some((f) => f.kind === "case-data-recorded")).toBe(true);
  });

  it("fails with ROW_DECODE_ERROR when a query row schema disagrees with the real trail", () => {
    const tracerScenario = GENERATED_SCENARIO_PACKS[0]?.build()[0]?.scenario;
    expect(tracerScenario).toBeDefined();
    if (tracerScenario === undefined) return;

    try {
      runScenarioWithTrail(tracerScenario, (trail) => mismatchedSchemaQuery.run(trail), { bin });
      expect.unreachable("Expected TrailQueryError(ROW_DECODE_ERROR)");
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(TrailQueryError);
      if (err instanceof TrailQueryError) {
        expect(err.code).toBe("ROW_DECODE_ERROR");
      }
    }
    try {
      runScenarioWithTrail(
        tracerScenario,
        // @ts-expect-error runScenarioWithTrail callback must be synchronous
        async (trail) => tableInfoQuery.run(trail),
        { bin },
      );
      expect.unreachable("Expected TrailQueryError(INVALID_TRAIL)");
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(TrailQueryError);
      if (err instanceof TrailQueryError) {
        expect(err.code).toBe("INVALID_TRAIL");
      }
    }
  });

  it("raises ScenarioTrailError when the scenario fails in telar", () => {
    const failing = storyScenario({
      id: scenarioId("guild/trail-fail"),
      title: "failing scenario for trail runner",
      stories: [storyId("story-1")],
      origin: { kind: "compiled-from-config", config: testConfig() },
    })
      .open(
        "$c1",
        { protocol: "conversation", data: { title: 123 } },
        { expect: { result: { ok: true } } },
      )
      .build();

    try {
      runScenarioWithTrail(failing, () => "unreachable", { bin });
      expect.unreachable("Expected ScenarioTrailError");
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(ScenarioTrailError);
      if (err instanceof ScenarioTrailError) {
        expect(err.code).toBe("RUN_FAILED");
      }
    }
  });

  it("raises ScenarioConfigError before starting telar when a send-hook scenario declares unreadable or rejected config", () => {
    const base = GENERATED_SCENARIO_PACKS[0]?.build()[0]?.scenario;
    expect(base).toBeDefined();
    if (base === undefined) return;

    for (const [config, code] of [
      ["team-config.json", "UNREADABLE_CONFIG"],
      [{ format: "telar-guild.config/1" }, "REJECTED_CONFIG"],
    ] as const) {
      let invoked = false;
      try {
        runScenarioWithTrail({ ...base, config }, () => "unreachable", {
          bin,
          invoke: () => {
            invoked = true;
            return { exitCode: 0, stdout: "", stderr: "" };
          },
        });
        expect.unreachable(`Expected ScenarioConfigError(${code})`);
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(ScenarioConfigError);
        if (err instanceof ScenarioConfigError) expect(err.code).toBe(code);
        expect(invoked).toBe(false);
      }
    }
  });
});
