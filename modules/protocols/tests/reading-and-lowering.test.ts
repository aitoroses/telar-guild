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
import {
  accountId,
  areaId,
  projectId,
  providerId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
} from "../../config/index.ts";
import * as P from "../index.ts";

const leadDone = contract("lead-done", {});
const resolutionArgs = (
  prior: readonly string[],
  resolved: readonly string[],
  status: "fixed" | "still-open" = "fixed",
) => ({
  priorFindings: prior.map((title) => ({ title, detail: "d", evidence: [] })),
  priorResolutions: resolved.map((title) => ({ title, status, note: "n" })),
});
const covers = (prior: readonly string[], resolved: readonly string[]) =>
  P.priorResolutionsEvaluator.evaluate(resolutionArgs(prior, resolved));

function buildSpec(cfg: AdmittedGuildConfig): TelarSpecV1 {
  const proj = P.projectOutcomeConfig(cfg);
  const nonEmpty = t.string({ nonEmpty: true });
  const data = fields({
    project: nonEmpty,
    round: nonEmpty,
    interruptedRound: engine(t.optional(nonEmpty)),
    interruptedHead: engine(t.optional(nonEmpty)),
    interruptedReader: engine(t.optional(nonEmpty)),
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
    children: [P.readingProtocol],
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
      roles: P.guildRoles.map(({ brief: _brief, ...r }) => r),
      classes: P.guildClasses,
      root: parent,
      protocols: [parent, P.readingProtocol, P.consultProtocol],
      roster: { seating: {}, caps: {} },
    }),
  );
}

function splitParts(spec: TelarSpecV1) {
  const { roster, ...casesPart } = spec;
  return { cases: casesPart, roster };
}

describe("T8.1 reading protocol, classes, and config projection", () => {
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

  it("keeps reading blind for reader roles and carries project on reading", () => {
    const spec = buildSpec(testConfig());
    expect(spec.protocols["reading"]?.roleViews).toEqual({
      architect: { view: "blind" },
      verifier: { view: "blind" },
      reviewer: { view: "blind" },
    });
    const readingSchema = spec.schemas["reading-data"];
    expect(readingSchema).toMatchObject({
      kind: "struct",
      fields: {
        project: { schema: { kind: "string", nonEmpty: true } },
      },
    });
  });

  it("holds prior resolutions only when they answer every prior finding once by title", () => {
    expect(covers([], [])).toEqual({ holds: true });
    expect(covers(["a", "b"], ["b", "a"])).toEqual({ holds: true });
    expect(covers(["a"], [])).toEqual({ holds: false });
    expect(covers(["a"], ["b"])).toEqual({ holds: false });
    expect(covers(["a"], ["a", "a"])).toEqual({ holds: false });
  });

  it("settles a Ready only when every prior finding is answered once and fixed", () => {
    const fixed = P.priorResolutionsFixedEvaluator.evaluate;
    expect(fixed(resolutionArgs([], []))).toEqual({ holds: true });
    expect(fixed(resolutionArgs(["a"], ["a"]))).toEqual({ holds: true });
    expect(fixed(resolutionArgs(["a"], ["a"], "still-open"))).toEqual({ holds: false });
    expect(fixed(resolutionArgs(["a"], []))).toEqual({ holds: false });
    expect(covers(["a"], ["a"])).toEqual(
      P.priorResolutionsEvaluator.evaluate(resolutionArgs(["a"], ["a"], "still-open")),
    );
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

    expect(original.rules).toEqual({
      areas: testConfig(base).data.areas.map((a) => a.id),
      projects: Object.fromEntries(
        testConfig(base).projects.map((p) => [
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
      accounts: testConfig(base).data.accounts.map((a) => ({
        id: a.id,
        provider: a.provider,
        cap: a.cap,
        enabled: a.enabled ?? true,
        ...(a.allowedAreas !== undefined ? { allowedAreas: [...a.allowedAreas] } : {}),
      })),
      routing: [],
    });
    expect(rebased.rules).not.toEqual(original.rules);
    // defaultBranch also reaches the GitHub observers as base, and nothing else in the cases part.
    const { roster: _r1, rules: _u1, checks: checks1, ...cases1 } = original;
    const { roster: _r2, rules: _u2, checks: checks2, ...cases2 } = rebased;
    expect(cases2).toEqual(cases1);
    const withoutBase = (checks: typeof checks1): unknown =>
      JSON.parse(JSON.stringify(checks).replaceAll(/"base":"[^"]*"/g, '"base":""'));
    expect(JSON.stringify(checks2)).toContain('"base":"trunk"');
    expect(withoutBase(checks2)).toEqual(withoutBase(checks1));
  });

  it("projects extended accounts (including providerOptions) and routing into rules without changing cases", () => {
    const base = testConfigInput();
    const baseline = P.guildInstallation(testConfig(base));
    const routed = P.guildInstallation(
      testConfig({
        ...base,
        accounts: [
          {
            id: accountId("account-primary"),
            provider: providerId("provider-a"),
            defaultModel: "claude-opus-4-6",
            defaultEffort: "xhigh",
            providerOptions: { mode: "bypassPermissions", tier: "priority" },
            cap: 0.9,
            allowedAreas: [areaId("core"), areaId("platform")],
            enabled: true,
          },
          {
            id: accountId("account-backup"),
            provider: providerId("provider-b"),
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "medium",
            cap: 0.5,
            enabled: false,
          },
        ],
        routing: [
          {
            match: { project: projectId("demo-app"), role: "architect" },
            prefer: {
              account: accountId("account-primary"),
              model: "claude-opus-4-6",
              effort: "max",
            },
            fallback: [{ account: accountId("account-backup") }],
          },
        ],
      }),
    );

    expect(routed.rules?.["accounts"]).toEqual([
      {
        id: "account-primary",
        provider: "provider-a",
        cap: 0.9,
        enabled: true,
        defaultModel: "claude-opus-4-6",
        defaultEffort: "xhigh",
        providerOptions: { mode: "bypassPermissions", tier: "priority" },
        allowedAreas: ["core", "platform"],
      },
      {
        id: "account-backup",
        provider: "provider-b",
        cap: 0.5,
        enabled: false,
        defaultModel: "claude-sonnet-4-6",
        defaultEffort: "medium",
      },
    ]);
    expect(routed.rules?.["routing"]).toEqual([
      {
        match: { project: "demo-app", role: "architect" },
        prefer: { account: "account-primary", model: "claude-opus-4-6", effort: "max" },
        fallback: [{ account: "account-backup" }],
      },
    ]);
    const { roster: _r1, rules: _u1, ...casesBase } = baseline;
    const { roster: _r2, rules: _u2, ...casesRouted } = routed;
    expect(casesRouted).toEqual(casesBase);
  });
});
