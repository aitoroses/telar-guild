import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import {
  admitGuildConfig,
  areaId,
  getAdmittedProject,
  kindId,
  projectId,
  repoId,
  seenPath,
  testConfigInput,
  type ProductionCheck,
  type RepoDraft,
} from "../index.ts";

const mkRepo = (id: string, productionCheck: ProductionCheck): RepoDraft => ({
  id: repoId(id),
  remote: `git@example.invalid:org/${id}.git`,
  defaultBranch: "main",
  idealPath: `docs/${id}.md`,
  ci: { _tag: "Checks", requiredChecks: ["ci"] },
  ciAccess: { _tag: "Public" },
  productionCheck,
});

function projectWith(productionReady: boolean, repos: readonly [RepoDraft, ...RepoDraft[]]) {
  const res = admitGuildConfig(
    testConfigInput({
      projects: [
        {
          id: projectId("p1"),
          area: areaId("core"),
          kinds: [kindId("service")],
          repos,
          doneWhen: "Observed",
          productionReady,
        },
      ],
    }),
  );
  if (Result.isFailure(res)) throw new Error("unexpected admission failure");
  const proj = getAdmittedProject(res.success, projectId("p1"));
  if (proj === undefined) throw new Error("missing p1");
  return proj;
}

describe("seenPath (ADR 0011, ADR 0043, Q6)", () => {
  const ep: ProductionCheck = {
    _tag: "Endpoint",
    url: "https://svc.example.invalid/health",
    expectStatus: 200,
  };
  const lq: ProductionCheck = {
    _tag: "LogQuery",
    source: "logs",
    query: "status=ok",
    command: ["log-query", "--source", "logs"],
  };
  const aj: ProductionCheck = { _tag: "AgentJudgment", instructions: "Verify live version" };
  const nr: ProductionCheck = { _tag: "NotProductionReady", reason: "library" };

  it("covers all five cases: not ready, Endpoint, LogQuery, AgentJudgment only, and mixed", () => {
    expect(seenPath(projectWith(false, [mkRepo("api", ep)]))).toBe("none");
    expect(seenPath(projectWith(false, [mkRepo("svc", aj)]))).toBe("none");
    expect(seenPath(projectWith(false, [mkRepo("lib", nr)]))).toBe("none");
    expect(seenPath(projectWith(true, [mkRepo("api", ep), mkRepo("lib", nr)]))).toBe("check");
    expect(seenPath(projectWith(true, [mkRepo("w", lq), mkRepo("lib", nr)]))).toBe("check");
    expect(seenPath(projectWith(true, [mkRepo("svc", aj), mkRepo("lib", nr)]))).toBe("judgment");
    expect(seenPath(projectWith(true, [mkRepo("svc", aj), mkRepo("api", ep)]))).toBe("check");
    expect(seenPath(projectWith(true, [mkRepo("svc", aj), mkRepo("w", lq)]))).toBe("check");
  });
});
