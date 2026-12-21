import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import {
  admitGuildConfig,
  improvementPolicies,
  projectId,
  testConfig,
  testConfigInput,
} from "../index.ts";

const base = testConfigInput();
const [project] = base.projects;
if (!project) throw new Error("Missing test project");
const identity = { project: "demo-app", area: "core" };

describe("improvement policies", () => {
  it("admits projects without an ideal document", () => {
    const { idealPath: _idealPath, ...repo } = project.repos[0];
    const admitted = testConfig({ garden: true, projects: [{ ...project, repos: [repo] }] });
    expect(admitted.projects[0]?.data.repos[0]).not.toHaveProperty("idealPath");
  });
  it("keeps both off until enabled and includes interviews with Retro", () => {
    const ordinary = testConfig();
    expect(ordinary.data.defaults).not.toHaveProperty("retro");
    expect(improvementPolicies(ordinary)).toEqual([]);
    expect(improvementPolicies(testConfig({ improvements: { approval: "tiered" } }))).toEqual([]);
    expect(improvementPolicies(testConfig({ retro: true, garden: true }))).toEqual([
      {
        ...identity,
        approval: "user",
        retro: { maxProposals: 5, everyOutcomes: 5, interviews: true },
        garden: { maxProposals: 5, everyOutcomes: 10 },
      },
    ]);
    expect(
      improvementPolicies(
        testConfig({ retro: { everyOutcomes: 2 }, garden: { everyOutcomes: 3 } }),
      ),
    ).toEqual([
      {
        ...identity,
        approval: "user",
        retro: { maxProposals: 5, everyOutcomes: 2, interviews: true },
        garden: { maxProposals: 5, everyOutcomes: 3 },
      },
    ]);
  });

  it("keeps the selection policy independent of interview permission and cadence", () => {
    const retro = { participation: "friction", interviews: true, everyOutcomes: 5 } as const;
    expect(improvementPolicies(testConfig({ retro }))).toEqual([
      { ...identity, approval: "user", retro: { ...retro, maxProposals: 5 } },
    ]);
  });
  it("resolves each project independently and lets a project remove inherited schedules", () => {
    const rotation = { every: "monthly", modes: ["shape", "verify"] } as const;
    const cfg = testConfig({
      improvements: { approval: "tiered" },
      retro: { everyOutcomes: 5 },
      garden: true,
      defaults: { garden: { maxProposals: 3, weeds: "weekly", rotation } },
      projects: [
        project,
        {
          ...project,
          id: projectId("manual"),
          overrides: { retro: true, garden: false, improvements: { approval: "user" } },
        },
        { ...project, id: projectId("disabled"), overrides: { retro: false, garden: false } },
      ],
    });
    expect(improvementPolicies(cfg)).toEqual([
      {
        ...identity,
        approval: "tiered",
        retro: { everyOutcomes: 5, maxProposals: 5, interviews: true },
        garden: { maxProposals: 3, weeds: "weekly", rotation },
      },
      {
        project: "manual",
        area: "core",
        approval: "user",
        retro: { maxProposals: 5, everyOutcomes: 5, interviews: true },
      },
    ]);
    expect(improvementPolicies(testConfig(cfg.raw))).toEqual(improvementPolicies(cfg));
  });

  it("honors area overrides and validates count and cadence forms", () => {
    const cfg = testConfig({
      defaults: { retro: false, garden: false },
      areas: base.areas.map((a) => ({
        ...a,
        overrides: {
          retro: { maxProposals: 10, cadence: "daily", interviews: false },
          garden: { weeds: { everyOutcomes: 1 }, maxProposals: 1 },
        },
      })),
    });
    expect(improvementPolicies(cfg)).toEqual([
      {
        ...identity,
        approval: "user",
        retro: { maxProposals: 10, cadence: "daily", interviews: false },
        garden: { weeds: { everyOutcomes: 1 }, maxProposals: 1 },
      },
    ]);
  });

  it.each([
    [{ improvements: { approval: "automatic" } }, "improvements.approval"],
    [{ retro: { participation: "sometimes" } }, "retro.participation"],
    [{ retro: { interviews: "true" } }, "retro.interviews"],
    [{ retro: { maxProposals: 11 } }, "retro.maxProposals"],
    [{ retro: { maxProposals: 0 } }, "retro.maxProposals"],
    [{ retro: { everyOutcomes: -2 } }, "retro.everyOutcomes"],
    [{ garden: { everyOutcomes: 0 } }, "garden.everyOutcomes"],
    [{ garden: { everyOutcomes: 1.5 } }, "garden.everyOutcomes"],
    [{ defaults: { retro: { cadence: "sometimes" } } }, "defaults.retro.cadence"],
    [{ garden: { weeds: { everyOutcomes: 0.1 } } }, "garden.weeds.everyOutcomes"],
    [{ garden: { rotation: { every: "daily", modes: ["verify"] } } }, "garden.rotation.every"],
    [{ garden: { rotation: { every: "weekly", modes: [] } } }, "garden.rotation.modes.0"],
    [
      { garden: { rotation: { every: "weekly", modes: ["shape", "shape"] } } },
      "garden.rotation.modes",
    ],
    [
      {
        projects: [
          {
            ...project,
            overrides: {
              garden: { rotation: { every: "weekly", modes: ["verify", "challenge"] } },
            },
          },
        ],
      },
      "projects.0.overrides.garden.rotation.modes.1",
    ],
    [
      { projects: [{ ...project, repos: [{ ...project.repos[0], overrides: { retro: true } }] }] },
      "projects.0.repos.0.overrides.retro",
    ],
  ] as const)("refuses invalid settings at %s", (partial, path) => {
    const result = admitGuildConfig({ ...base, ...partial });
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result))
      expect(result.failure.map((problem) => problem.path.join("."))).toContain(path);
  });
});
