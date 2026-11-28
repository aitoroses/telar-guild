import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { StdTypedRefSchema } from "../../messages/index.ts";
import * as P from "../../protocols/index.ts";
import { invokeTelar, resolvePinnedTelarBin, scenario, scenarioId } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

describe("T8.1 pinned telar proof of byField, reading, proof, where, and ended-in", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("proves byField projection, blind reading/proof views, non-empty reopen findings, and where/ended-in", () => {
    const proj = P.projectOutcomeConfig(testConfig());
    const refs = new Map<Schema.Top, P.SchemaName>([
      [StdTypedRefSchema, P.schemaName("typed-ref")],
    ]);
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
      requireDesignReview: {
        owner: "engine",
        schema: Schema.Boolean,
        byField: { field: "project", values: proj.requireDesignReview },
        default: proj.defaultRequireDesignReview,
        allowFromParentEffect: false,
      },
    });
    const [open, done] = [P.stateName("open"), P.stateName("done")];
    const spec = P.defineSpec({
      name: P.specName("t8-pr1-proof"),
      governedBy: P.guildClassName("decide-as-user"),
      schemas: {
        "typed-ref": P.lowerEffectSchema(StdTypedRefSchema),
        ...P.COMPARE_SCHEMAS,
        ...reading.schemas,
        "parent-open": fields.openData,
        "parent-data": fields.data,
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
          steps: [
            P.stepDecl({
              name: P.stepName("finish"),
              from: open,
              to: done,
              needs: [
                P.childrenEndedInNeed({
                  protocol: P.protocolName("reading"),
                  state: P.stateName("ready"),
                  where: { childField: "round", parentField: "round" },
                  allowEmpty: false,
                }),
                P.childrenEndedInNeed({
                  protocol: P.protocolName("proof"),
                  state: P.stateName("written"),
                  allowEmpty: false,
                }),
              ],
            }),
          ],
        }),
        reading: P.readingProtocol(reading.readingFields),
        proof: P.proofProtocol(reading.proofFields),
      },
      roster: P.rosterDecl({ seating: {}, caps: {} }),
    });

    const ref = { kind: "case", id: "sc-1", title: "Order proof scenario" };
    const built = scenario({
      id: scenarioId("t8/pr1-reading-proof-lowering"),
      title: "T8.1 proves byField projection, blind reading/proof views, and where/ended-in",
      spec,
    })
      .world({ clockStart: "2026-01-01T00:00:00Z" })
      .open(
        "$p",
        { protocol: "parent", data: { project: "demo-app", round: "r2" } },
        { data: { $p: { seenBy: "check", requireDesignReview: true } } },
      )
      .open("$pr", {
        protocol: "proof",
        parent: "$p",
        forRole: "verifier",
        data: {
          project: "demo-app",
          title: "Outcome title",
          doneWhen: "Checks green",
          subtraction: "Remove old helper",
        },
      })
      .open("$r_old", {
        protocol: "reading",
        parent: "$p",
        forRole: "architect",
        data: { reader: "architect", round: "r1", head: "h1" },
      })
      .open("$r_arch", {
        protocol: "reading",
        parent: "$p",
        forRole: "architect",
        data: { reader: "architect", round: "r2", head: "h2" },
      })
      .open("$r_ver", {
        protocol: "reading",
        parent: "$p",
        forRole: "verifier",
        data: { reader: "verifier", round: "r2", head: "h2" },
      })
      .open("$r_rev", {
        protocol: "reading",
        parent: "$p",
        forRole: "reviewer",
        data: { reader: "reviewer", round: "r2", head: "h2" },
      })
      .bindSeat("$s_proof", { binding: "case", role: "verifier", case: "$pr" })
      .bindSeat("$s_old", { binding: "case", role: "architect", case: "$r_old" })
      .bindSeat("$s_arch", { binding: "case", role: "architect", case: "$r_arch" })
      .bindSeat(
        "$s_ver",
        { binding: "case", role: "verifier", case: "$r_ver" },
        {
          views: {
            $s_ver: { visibleCases: ["$r_ver", "$p"], hiddenCases: ["$r_arch", "$r_rev", "$pr"] },
          },
        },
      )
      .bindSeat("$s_rev", { binding: "case", role: "reviewer", case: "$r_rev" })
      .bindSeat("$wrong", { binding: "case", role: "verifier", case: "$r_arch" })
      .answer(
        { case: "$r_arch", seat: "$wrong", payload: { _tag: "Ready", findings: [] } },
        { expect: { result: { ok: false, code: "WRONG_ROLE" } } },
      )
      .answer(
        { case: "$r_old", seat: "$s_old", payload: { _tag: "Reopen", findings: [] } },
        {
          expect: {
            result: {
              ok: false,
              code: "INVALID_ANSWER_SHAPE",
              fields: [{ path: "/findings", code: "too-short" }],
            },
          },
        },
      )
      .answer(
        {
          case: "$r_old",
          seat: "$s_old",
          payload: {
            _tag: "Reopen",
            findings: [{ title: "Needs split", detail: "Too large for one pass", evidence: [] }],
          },
        },
        { expect: { states: { $r_old: "reopen" } } },
      )
      .answer(
        { case: "$pr", seat: "$s_proof", payload: { scenarios: [ref] } },
        { expect: { states: { $pr: "written" } } },
      )
      .answer(
        { case: "$r_arch", seat: "$s_arch", payload: { _tag: "Ready", findings: [] } },
        { expect: { states: { $r_arch: "ready", $p: "open" } } },
      )
      .answer(
        { case: "$r_ver", seat: "$s_ver", payload: { _tag: "Ready", findings: [], ran: [ref] } },
        { expect: { states: { $r_ver: "ready", $p: "open" } } },
      )
      .answer(
        {
          case: "$r_rev",
          seat: "$s_rev",
          payload: { _tag: "Ready", findings: [], testFindings: [] },
        },
        { expect: { states: { $r_rev: "ready", $p: "done" }, phases: { $p: "closed" } } },
      )
      .build();

    const dir = mkdtempSync(path.join(tmpdir(), "telar-t8-pr1-"));
    try {
      const file = path.join(dir, "pr1.scenario.json");
      writeFileSync(file, JSON.stringify(built));
      const run = invokeTelar(bin, ["scenario", "run", file], { cwd: REPO_ROOT });
      expect(run.exitCode, run.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
