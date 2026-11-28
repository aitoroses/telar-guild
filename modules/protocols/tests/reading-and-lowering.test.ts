import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig, testConfigInput, type AdmittedGuildConfig } from "../../config/index.ts";
import { StdTypedRefSchema } from "../../messages/index.ts";
import * as P from "../index.ts";

function buildSpec(cfg: AdmittedGuildConfig): P.CompiledSpec {
  const proj = P.projectOutcomeConfig(cfg);
  const refs = new Map<Schema.Top, P.SchemaName>([[StdTypedRefSchema, P.schemaName("typed-ref")]]);
  const reading = P.compileReadingSchemas({ refs });
  const fields = P.compileProtocolFieldTable({
    project: { owner: "caller", schema: Schema.NonEmptyString },
    round: { owner: "caller", schema: Schema.NonEmptyString },
    seenBy: {
      owner: "engine",
      schema: Schema.Literals(["check", "judgment", "none"]),
      byField: { field: "project", values: proj.seenBy },
      default: "none",
      allowFromParentEffect: false,
    },
  });
  const [open, done] = [P.stateName("open"), P.stateName("done")];
  return P.compileSpec(
    P.defineSpec({
      name: P.specName("reading-proof-check"),
      governedBy: P.guildClassName("decide-as-user"),
      schemas: {
        "typed-ref": P.lowerEffectSchema(StdTypedRefSchema),
        ...P.COMPARE_SCHEMAS,
        ...reading.schemas,
        "parent-open": fields.openData,
        "parent-data": fields.data,
        "lead-done": P.structSchema({}),
      },
      classes: P.GUILD_CLASSES,
      roles: P.GUILD_ROLES,
      checks: P.COMPARE_CHECKS,
      root: P.protocolName("parent"),
      protocols: {
        parent: P.protocolDecl({
          states: [open, done],
          start: open,
          final: [done],
          data: P.schemaName("parent-data"),
          openData: P.schemaName("parent-open"),
          engineManagedFields: fields.engineManagedFields,
          children: [P.protocolName("reading"), P.protocolName("proof")],
          bounds: {
            reopens: {
              max: proj.defaultMaxReopenRounds,
              byField: { field: "project", values: proj.maxReopenRounds },
              onLimit: P.guildRoleName("lead"),
            },
          },
          steps: [
            P.stepDecl({
              name: P.stepName("reopen"),
              from: open,
              to: open,
              needs: [P.answerNeed([P.guildRoleName("lead")], P.schemaName("lead-done"))],
              bound: P.boundRef(P.boundName("reopens")),
            }),
            P.stepDecl({
              name: P.stepName("escalate-reopens"),
              from: open,
              to: done,
              needs: [
                P.answerNeed([P.guildRoleName("lead")], P.schemaName("lead-done")),
                P.boundReachedNeed(P.stepName("reopen")),
              ],
            }),
          ],
        }),
        reading: P.readingProtocol(reading.readingFields),
        proof: P.proofProtocol(reading.proofFields),
      },
      roster: P.rosterDecl({ seating: {}, caps: {} }),
    }),
  );
}

describe("T8.1 lowering, reading/proof protocols, classes, and config projection", () => {
  it("declares go, merge, accept-regression; enforces byField type; changes casesHash on productionReady", () => {
    for (const cls of ["go", "merge", "accept-regression"] as const) {
      expect(P.GUILD_CLASSES[cls].authorizedRoles).toContain("lead");
      expect(P.GUILD_CLASSES[cls].delegatedWhenAway).toBeUndefined();
    }
    const badTable: P.ProtocolFieldTable = {
      seenBy: {
        owner: "engine",
        schema: Schema.NonEmptyString,
        byField: { field: "project", values: { p1: "check" } },
        default: "none",
        // @ts-expect-error byField forbids allowFromParentEffect: true
        allowFromParentEffect: true,
      },
    };
    expect(badTable).toBeDefined();

    const base = testConfigInput();
    const first = base.projects[0];
    if (first === undefined) throw new Error("missing fixture project");
    const ready = buildSpec(testConfig(base));
    const notReady = buildSpec(
      testConfig({ ...base, projects: [{ ...first, productionReady: false }] }),
    );
    expect(ready.version.casesHash).not.toBe(notReady.version.casesHash);
    expect(ready.version.rosterHash).toBe(notReady.version.rosterHash);
  });

  it("keeps reading and proof blind for reader roles and annotates every leaf answer field", () => {
    const compiled = buildSpec(testConfig());
    expect(compiled.spec.protocols["reading"]?.roleViews).toEqual({
      architect: { view: "blind" },
      verifier: { view: "blind" },
      reviewer: { view: "blind" },
    });
    expect(compiled.spec.protocols["proof"]?.roleViews).toEqual({
      architect: { view: "blind" },
      verifier: { view: "blind" },
    });
    const schemas = compiled.spec.schemas;
    const missing: string[] = [];
    const seen = new Set<string>();
    const walk = (node: P.TypeSchema, at: string): void => {
      if (
        node.kind === "string" ||
        node.kind === "number" ||
        node.kind === "boolean" ||
        node.kind === "enum"
      ) {
        if (!node.description || !node.audience) missing.push(at);
      } else if (node.kind === "array") walk(node.item, `${at}[]`);
      else if (node.kind === "struct") {
        for (const [k, f] of Object.entries(node.fields)) {
          if (k !== "_tag") walk(f.schema, `${at}.${k}`);
        }
      } else if (node.kind === "union") {
        for (const [k, v] of Object.entries(node.variants)) walk(v, `${at}<${k}>`);
      } else if (node.kind === "ref" && !seen.has(node.schema)) {
        seen.add(node.schema);
        const target = schemas[node.schema];
        if (target !== undefined) walk(target, `${at}->${node.schema}`);
      }
    };
    for (const shape of ["proof-written", "shape-reading", "proof-reading", "break-reading"]) {
      const root = schemas[shape];
      expect(root, shape).toBeDefined();
      if (root !== undefined) walk(root, shape);
    }
    expect(missing).toEqual([]);
  });
});
