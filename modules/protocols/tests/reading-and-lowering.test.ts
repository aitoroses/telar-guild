import {
  answer,
  bound,
  boundReached,
  compile,
  contract,
  engine,
  fields,
  installation,
  protocol,
  step,
  t,
  type TelarSpecV1,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { testConfig, testConfigInput, type AdmittedGuildConfig } from "../../config/index.ts";
import { canonicalJcs } from "../../primitives/index.ts";
import * as P from "../index.ts";

const leadDone = contract("lead-done", {});

function buildSpec(cfg: AdmittedGuildConfig): TelarSpecV1 {
  const proj = P.projectOutcomeConfig(cfg);
  const nonEmpty = t.string({ nonEmpty: true });
  const data = fields({
    project: nonEmpty,
    round: nonEmpty,
    seenBy: engine.byField(t.enum(["check", "judgment", "none"]), {
      field: "project",
      values: proj.seenBy,
      default: "none",
    }),
  });
  const reopens = bound("reopens", {
    max: proj.defaultMaxReopenRounds,
    byField: { field: data.project, values: proj.maxReopenRounds },
    onLimit: P.lead,
  });
  const parent = protocol("parent", {
    states: ["open", "done"],
    start: "open",
    final: ["done"],
    data,
    children: [P.readingProtocol, P.proofProtocol],
    steps: [
      step("reopen", {
        from: "open",
        to: "open",
        needs: [answer(P.lead, leadDone)],
        bound: reopens,
      }),
      step("escalate-reopens", {
        from: "open",
        to: "done",
        needs: [answer(P.lead, leadDone), boundReached("reopen")],
      }),
    ],
  });
  return compile(
    installation({
      name: "reading-proof-check",
      governedBy: P.decideAsUser,
      roles: P.guildRoles,
      classes: P.guildClasses,
      root: parent,
      protocols: [parent, P.readingProtocol, P.proofProtocol],
      roster: { seating: {}, caps: {} },
    }),
  );
}

function splitParts(spec: TelarSpecV1) {
  const { roster, ...casesPart } = spec;
  return { cases: canonicalJcs(casesPart), roster: canonicalJcs(roster) };
}

describe("T8.1 reading/proof protocols, classes, and config projection", () => {
  it("declares go, merge, accept-regression; enforces byField type; changes cases part on productionReady", () => {
    for (const cls of ["go", "merge", "accept-regression"] as const) {
      expect(P.GUILD_CLASSES[cls].authorizedRoles).toContain("lead");
      expect(P.GUILD_CLASSES[cls].delegatedWhenAway).toBeUndefined();
    }

    const base = testConfigInput();
    const first = base.projects[0];
    if (first === undefined) throw new Error("missing fixture project");
    const ready = splitParts(buildSpec(testConfig(base)));
    const notReady = splitParts(
      buildSpec(testConfig({ ...base, projects: [{ ...first, productionReady: false }] })),
    );
    expect(ready.cases).not.toBe(notReady.cases);
    expect(ready.roster).toBe(notReady.roster);
  });

  it("keeps reading and proof blind for reader roles", () => {
    const spec = buildSpec(testConfig());
    expect(spec.protocols["reading"]?.roleViews).toEqual({
      architect: { view: "blind" },
      verifier: { view: "blind" },
      reviewer: { view: "blind" },
    });
    expect(spec.protocols["proof"]?.roleViews).toEqual({
      architect: { view: "blind" },
      verifier: { view: "blind" },
    });
  });
});
