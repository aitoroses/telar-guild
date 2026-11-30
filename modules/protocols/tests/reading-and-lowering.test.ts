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
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { testConfig, testConfigInput, type AdmittedGuildConfig } from "../../config/index.ts";
import * as P from "../index.ts";

const leadDone = contract("lead-done", {});

function buildSpec(cfg: AdmittedGuildConfig): P.CompiledSpec {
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
  return P.compileSpec(
    compile(
      installation({
        name: "reading-proof-check",
        governedBy: P.decideAsUser,
        roles: P.guildRoles,
        classes: P.guildClasses,
        root: parent,
        protocols: [parent, P.readingProtocol, P.proofProtocol],
        roster: { seating: {}, caps: {} },
      }),
    ),
  );
}

describe("T8.1 lowering, reading/proof protocols, classes, and config projection", () => {
  it("declares go, merge, accept-regression; enforces byField type; changes casesHash on productionReady", () => {
    for (const cls of ["go", "merge", "accept-regression"] as const) {
      expect(P.GUILD_CLASSES[cls].authorizedRoles).toContain("lead");
      expect(P.GUILD_CLASSES[cls].delegatedWhenAway).toBeUndefined();
    }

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

  it("keeps reading and proof blind for reader roles", () => {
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
  });
});
