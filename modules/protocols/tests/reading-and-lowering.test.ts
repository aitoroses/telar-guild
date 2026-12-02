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
  return { cases: casesPart, roster };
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
    expect(ready.cases).not.toEqual(notReady.cases);
    expect(ready.roster).toEqual(notReady.roster);
  });

  it("keeps reading and proof blind for reader roles and carries project on reading", () => {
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
    const readingSchema = spec.schemas["reading-data"];
    expect(readingSchema).toMatchObject({
      kind: "struct",
      fields: {
        project: { schema: { kind: "string", nonEmpty: true } },
      },
    });
  });

  it("compiles projects into rules.projects so repo changes do not change the cases part", () => {
    const base = testConfigInput();
    const first = base.projects[0];
    if (first === undefined) throw new Error("missing fixture project");
    const repo0 = first.repos[0];
    if (repo0 === undefined) throw new Error("missing fixture repo");
    const original = P.guildInstallation(testConfig(base));
    const rebased = P.guildInstallation(
      testConfig({
        ...base,
        projects: [
          {
            ...first,
            repos: [{ ...repo0, defaultBranch: "trunk" }, ...first.repos.slice(1)],
          },
          ...base.projects.slice(1),
        ],
      }),
    );

    const admittedBase = testConfig(base);
    expect(original.rules).toEqual({
      areas: admittedBase.data.areas.map((a) => a.id),
      projects: Object.fromEntries(
        admittedBase.projects.map((p) => [
          p.data.id,
          {
            area: p.data.area,
            repos: p.data.repos.map((r) => ({
              id: r.id,
              remote: r.remote,
              defaultBranch: r.defaultBranch,
            })),
          },
        ]),
      ),
      providerPool: admittedBase.data.providerPool,
    });
    expect(rebased.rules).not.toEqual(original.rules);
    const { roster: _r1, rules: _u1, ...cases1 } = original;
    const { roster: _r2, rules: _u2, ...cases2 } = rebased;
    expect(cases2).toEqual(cases1);
  });
});
