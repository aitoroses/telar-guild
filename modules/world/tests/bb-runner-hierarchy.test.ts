import { describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type ShowCase,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import {
  bbRunner,
  bbThreadListArgs,
  bbThreadTitle,
  parseBbProjectCreate,
  resolveParentThread,
} from "../index.ts";
import {
  createWorkspaceBox,
  flagArgOf,
  makeCase,
  onlySpawn,
  processResult,
  projectArgOf,
} from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: project ensure, titles, and thread hierarchy", () => {
  it("ensures a bb project from powers.roots.config when options.project is unset, skips when set, and rejects bad replies or missing config root", () => {
    expect(parseBbProjectCreate('{"id":"proj_top"}')).toEqual({ id: "proj_top" });
    expect(parseBbProjectCreate('{"project":{"id":"proj_nested"}}')).toEqual({ id: "proj_nested" });
    for (const bad of ["not-json", "null", "[]", "{}", '{"id":""}', '{"project":{}}']) {
      expect(() => parseBbProjectCreate(bad)).toThrow(RunnerError);
    }

    const seat = {
      installation: "acme",
      seat: "s-000010",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };

    const runWith = (
      roots: Readonly<Record<string, string>>,
      projectReply: WorldProcessResult,
      options: { readonly project?: string } = {},
    ) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        read: fakeRead(),
        roots,
        files: fakeFiles(),
        network() {
          throw new Error("the bb runner makes no network call");
        },
        process(req): WorldProcessResult {
          if (req.executable === "telar") return processResult(1, "", "telar unavailable");
          calls.push(req);
          const [group, sub] = req.args ?? [];
          if (group === "project" && sub === "create") return projectReply;
          if (group === "thread" && sub === "spawn") return processResult(0, '{"id":"thr_99"}');
          return processResult(0, "{}");
        },
      };
      return {
        calls,
        wake: () =>
          bbRunner.wake({ debts: [], continuing: false, seat, prompt: "hi", options }, powers),
      };
    };

    const baseRoots = {
      config: "/team/acme",
      home: "/state/roots/home",
      repos: "/state/roots/repos",
      workspaces: "/state/roots/workspaces",
    };

    const autoNested = runWith(baseRoots, processResult(0, '{"project":{"id":"proj_nested_1"}}'));
    expect(autoNested.wake()).toMatchObject({ ref: "thr_99", state: "working" });
    expect(autoNested.calls.map((c) => c.args)).toEqual([
      ["project", "create", "--name", "acme", "--root", "/team/acme", "--json"],
      bbThreadListArgs,
      expect.arrayContaining(["thread", "spawn", "--project", "proj_nested_1"]),
    ]);

    const explicit = runWith(
      { home: "/state/roots/home" },
      processResult(1, "", "should not run"),
      { project: "proj_explicit" },
    );
    expect(explicit.wake()).toMatchObject({ ref: "thr_99", state: "working" });
    expect(explicit.calls).toHaveLength(2);
    expect(explicit.calls[0]?.args).toEqual(bbThreadListArgs);
    expect(explicit.calls[1]?.args?.slice(0, 2)).toEqual(["thread", "spawn"]);
    expect(projectArgOf(explicit.calls[1]?.args)).toBe("proj_explicit");

    for (const badReply of [
      processResult(1, "", "bb project create failed"),
      processResult(0, "not-json"),
      processResult(0, "{}"),
    ]) {
      const failed = runWith(baseRoots, badReply);
      expect(() => failed.wake()).toThrow(RunnerError);
      expect(failed.calls).toHaveLength(1);
    }

    for (const badRoots of [
      { home: "/state/roots/home" },
      { config: "", home: "/state/roots/home" },
    ]) {
      const missingConfig = runWith(badRoots, processResult(0, '{"id":"proj_unused"}'));
      expect(() => missingConfig.wake()).toThrow(RunnerError);
      expect(missingConfig.calls).toHaveLength(0);
    }
  });

  it("formats readable bbThreadTitle for every binding kind and truncates long titles to 48 chars", () => {
    const longTitle =
      "  G1   #3   A3.1   Add a very long descriptive title that exceeds forty eight characters  ";
    const read = fakeRead({
      cases: [
        makeCase("c-000001", "area", { area: "default" }),
        makeCase("c-000002", "conversation", { area: "ops", title: "Weekly   triage" }),
        makeCase("c-000003", "outcome", { project: "guild-cfg", title: longTitle }),
        makeCase("c-000004", "reading", { project: "guild-cfg" }),
        makeCase("c-000005", "judgment", {}),
      ],
    });

    const truncated = bbThreadTitle(
      {
        installation: "guild-g1",
        seat: "s-000010",
        role: "builder",
        binding: { kind: "case", case_id: "c-000003" },
      },
      read,
    );
    expect(truncated).toBe(
      "builder · guild-cfg · c-000003: G1 #3 A3.1 Add a very long descriptive title th…",
    );
    const titlePart = truncated.split(": ")[1] ?? "";
    expect(Array.from(titlePart).length).toBeLessThanOrEqual(48);

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000011",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-000004" },
        },
        read,
      ),
    ).toBe("reviewer · guild-cfg · c-000004");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000012",
          role: "topic",
          binding: { kind: "case", case_id: "c-000002" },
        },
        read,
      ),
    ).toBe("topic · ops · c-000002: Weekly triage");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000013",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-000005" },
        },
        read,
      ),
    ).toBe("reviewer · c-000005");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000005",
          role: "lead",
          binding: { kind: "field", field: "project", value: "guild-cfg" },
        },
        read,
      ),
    ).toBe("lead · guild-cfg");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000006",
          role: "architect",
          binding: { kind: "field", field: "project", value: "guild-cfg" },
        },
        read,
      ),
    ).toBe("architect · guild-cfg");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000001",
          role: "area",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-000001" },
        },
        read,
      ),
    ).toBe("area · default");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000009",
          role: "area-architect",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-999999" },
        },
        read,
      ),
    ).toBe("area-architect · c-999999");

    expect(
      bbThreadTitle(
        {
          installation: "guild-g1",
          seat: "s-000002",
          role: "chief-of-staff",
          binding: { kind: "all" },
        },
        read,
      ),
    ).toBe("guild-g1 · chief-of-staff");
  });

  it("derives parentThread from active seats hierarchy and preserves explicit override", () => {
    const cosSeat: FakeReadSeat = {
      id: "s-cos",
      role: "chief-of-staff",
      binding: { kind: "all" },
      labels: {},
      phase: "active",
      holder: { runner: "bb", thread: "thr_cos", ref: "thr_cos" },
      eligibleFor: ["c-area", "c-topic", "c-out", "c-read"],
    };
    const areaSeat: FakeReadSeat = {
      id: "s-area",
      role: "area",
      binding: { kind: "ancestor", protocol: "area", case: "c-area" },
      labels: {},
      phase: "active",
      holder: { runner: "bb", thread: "thr_area", ref: "thr_area" },
      eligibleFor: ["c-area", "c-topic"],
    };
    const leadSeat: FakeReadSeat = {
      id: "s-lead",
      role: "lead",
      binding: { kind: "field", field: "project", value: "storefront" },
      labels: {},
      phase: "active",
      holder: { runner: "bb", thread: "thr_lead", ref: "thr_lead" },
      eligibleFor: ["c-out", "c-read"],
    };

    const withAll = { read: fakeRead({ seats: [cosSeat, areaSeat, leadSeat] }) };
    const withoutLead = { read: fakeRead({ seats: [cosSeat, areaSeat] }) };

    expect(
      resolveParentThread(
        { installation: "acme", seat: "s-cos", role: "chief-of-staff", binding: { kind: "all" } },
        {},
        withAll,
      ),
    ).toBeUndefined();
    expect(
      resolveParentThread(
        { installation: "acme", seat: "s-maint", role: "maintainer", binding: { kind: "all" } },
        {},
        withAll,
      ),
    ).toBeUndefined();
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-lead",
          role: "lead",
          binding: { kind: "field", field: "project", value: "storefront" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_cos");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-area",
          role: "area",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-area" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_cos");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-topic",
          role: "topic",
          binding: { kind: "case", case_id: "c-topic" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_area");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-builder",
          role: "builder",
          binding: { kind: "case", case_id: "c-out" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_lead");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-rev",
          role: "reviewer",
          binding: { kind: "case", case_id: "c-read" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_lead");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-arch",
          role: "architect",
          binding: { kind: "field", field: "project", value: "storefront" },
        },
        {},
        withAll,
      ),
    ).toBe("thr_cos");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-builder",
          role: "builder",
          binding: { kind: "case", case_id: "c-out" },
        },
        {},
        withoutLead,
      ),
    ).toBe("thr_cos");
    expect(
      resolveParentThread(
        {
          installation: "acme",
          seat: "s-builder",
          role: "builder",
          binding: { kind: "case", case_id: "c-out" },
        },
        { parentThread: "thr_override" },
        withAll,
      ),
    ).toBe("thr_override");
  });

  it("spawns under a seat's thread only while that seat holds a ref", () => {
    const cosSeat: FakeReadSeat = {
      id: "s-cos",
      role: "chief-of-staff",
      binding: { kind: "all" },
      labels: {},
      phase: "active",
      holder: { runner: "bb", thread: "thr_cos", ref: "thr_cos" },
      eligibleFor: ["c-out"],
    };
    const lead: FakeReadSeat = {
      id: "s-lead",
      role: "lead",
      binding: { kind: "field", field: "project", value: "storefront" },
      labels: {},
      phase: "active",
      holder: {},
      eligibleFor: ["c-out"],
    };
    const builder = {
      installation: "acme",
      seat: "s-builder",
      role: "builder",
      binding: { kind: "case", case_id: "c-out" },
    } as const;
    const spawnParent = (leadHolder: FakeReadSeat["holder"]): string | undefined => {
      const box = createWorkspaceBox();
      try {
        const seats = [cosSeat, { ...lead, holder: leadHolder }];
        bbRunner.wake(
          {
            debts: [],
            continuing: false,
            seat: builder,
            prompt: "build",
            options: { project: "bb_proj" },
          },
          box.powers({ seats }),
        );
        const spawn = box.bbCalls.find((c) => c.args?.[0] === "thread" && c.args[1] === "spawn");
        return flagArgOf(spawn?.args, "--parent-thread");
      } finally {
        box.cleanup();
      }
    };

    expect(spawnParent({ runner: "bb", thread: "thr_lead_gone" })).toBe("thr_cos");
    expect(spawnParent({ runner: "bb", thread: "thr_lead", ref: "thr_lead" })).toBe("thr_lead");
  });

  it("runs no bb section command, refuses a section option, and nests multi-area projects under their area seat", () => {
    expect(bbRunner.admitOptions({ section: "web" })).toMatchObject({
      ok: false,
      issues: [{ path: ["section"] }],
    });

    const box = createWorkspaceBox();
    try {
      const sfOrigin = box.origin("storefront");
      const opsOrigin = box.origin("ops");
      const multiRules = {
        areas: ["web", "infra"],
        projects: {
          storefront: {
            area: "web",
            repos: [{ id: "storefront", remote: sfOrigin, defaultBranch: "main" }],
          },
          ops: {
            area: "infra",
            repos: [{ id: "ops", remote: opsOrigin, defaultBranch: "main" }],
          },
        },
      };
      const singleRules = {
        areas: ["web"],
        projects: {
          storefront: {
            area: "web",
            repos: [{ id: "storefront", remote: sfOrigin, defaultBranch: "main" }],
          },
        },
      };
      const areaWebCase = makeCase("c-area-web", "area", { area: "web" });
      const areaInfraCase = makeCase("c-area-infra", "area", { area: "infra" });

      const cosSeatRef = {
        installation: "acme",
        seat: "s-cos",
        role: "chief-of-staff",
        binding: { kind: "all" } as const,
      };
      const areaWebSeatRef = {
        installation: "acme",
        seat: "s-area-web",
        role: "area",
        binding: { kind: "ancestor", protocol: "area", case_id: "c-area-web" } as const,
      };
      const areaArchWebSeatRef = {
        installation: "acme",
        seat: "s-area-arch-web",
        role: "area-architect",
        binding: { kind: "ancestor", protocol: "area", case_id: "c-area-web" } as const,
      };
      const leadSfSeatRef = {
        installation: "acme",
        seat: "s-lead-sf",
        role: "lead",
        binding: { kind: "field", field: "project", value: "storefront" } as const,
      };
      const archSfSeatRef = {
        installation: "acme",
        seat: "s-arch-sf",
        role: "architect",
        binding: { kind: "field", field: "project", value: "storefront" } as const,
      };
      const leadOpsSeatRef = {
        installation: "acme",
        seat: "s-lead-ops",
        role: "lead",
        binding: { kind: "field", field: "project", value: "ops" } as const,
      };
      const archOpsSeatRef = {
        installation: "acme",
        seat: "s-arch-ops",
        role: "architect",
        binding: { kind: "field", field: "project", value: "ops" } as const,
      };
      const leadUnmappedSeatRef = {
        installation: "acme",
        seat: "s-lead-unmapped",
        role: "lead",
        binding: { kind: "field", field: "project", value: "unmapped" } as const,
      };

      const activeCos: FakeReadSeat = {
        id: "s-cos",
        role: "chief-of-staff",
        binding: { kind: "all" },
        labels: {},
        phase: "active",
        holder: { runner: "bb", thread: "thr_cos", ref: "thr_cos" },
        eligibleFor: ["c-area-web", "c-area-infra"],
      };
      const activeAreaWeb: FakeReadSeat = {
        id: "s-area-web",
        role: "area",
        binding: { kind: "ancestor", protocol: "area", case: "c-area-web" },
        labels: {},
        phase: "active",
        holder: { runner: "bb", thread: "thread_area_web", ref: "thread_area_web" },
        eligibleFor: ["c-area-web"],
      };

      const multiRead = {
        read: fakeRead({
          rules: multiRules,
          cases: [areaWebCase, areaInfraCase],
          seats: [activeCos, activeAreaWeb],
        }),
      };
      const multiWithoutAreaRead = {
        read: fakeRead({
          rules: multiRules,
          cases: [areaWebCase, areaInfraCase],
          seats: [activeCos],
        }),
      };
      expect(resolveParentThread(cosSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(areaWebSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(areaArchWebSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(leadSfSeatRef, {}, multiRead)).toBe("thread_area_web");
      expect(resolveParentThread(archSfSeatRef, {}, multiRead)).toBe("thread_area_web");
      expect(resolveParentThread(leadOpsSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(archOpsSeatRef, {}, multiRead)).toBeUndefined();
      expect(resolveParentThread(leadSfSeatRef, {}, multiWithoutAreaRead)).toBeUndefined();
      expect(resolveParentThread(archSfSeatRef, {}, multiWithoutAreaRead)).toBeUndefined();
      expect(resolveParentThread(leadUnmappedSeatRef, {}, multiRead)).toBe("thr_cos");

      const singleRead = {
        read: fakeRead({
          rules: singleRules,
          cases: [areaWebCase],
          seats: [activeCos, activeAreaWeb],
        }),
      };
      expect(resolveParentThread(cosSeatRef, {}, singleRead)).toBeUndefined();
      expect(resolveParentThread(leadSfSeatRef, {}, singleRead)).toBe("thr_cos");
      expect(resolveParentThread(archSfSeatRef, {}, singleRead)).toBe("thr_cos");

      const runWake = (
        input: {
          readonly cases?: readonly ShowCase[];
          readonly seats?: readonly FakeReadSeat[];
          readonly rules?: unknown;
        },
        seat:
          | typeof cosSeatRef
          | typeof areaWebSeatRef
          | typeof leadSfSeatRef
          | typeof archSfSeatRef,
      ) => {
        const calls: WorldProcessRequest[] = [];
        const base = box.powers(input);
        const powers: WorldPowers = {
          ...base,
          process(req): WorldProcessResult {
            if (req.executable === "bb") {
              const [g, sub] = req.args ?? [];
              // The seat-thread listing before each spawn is covered in bb-seat-threads.test.ts.
              if (g === "thread" && sub === "list") return base.process(req);
              calls.push(req);
              if (g === "thread" && sub === "spawn") {
                return processResult(0, '{"id":"thr_spawned"}');
              }
            }
            return base.process(req);
          },
        };
        bbRunner.wake(
          { debts: [], continuing: false, seat, prompt: "go", options: { project: "proj_1" } },
          powers,
        );
        return calls;
      };

      const cosArgs = onlySpawn(
        runWake({ rules: multiRules, cases: [areaWebCase, areaInfraCase] }, cosSeatRef),
      );
      expect(flagArgOf(cosArgs, "--parent-thread")).toBeUndefined();

      const areaArgs = onlySpawn(
        runWake(
          { rules: multiRules, cases: [areaWebCase, areaInfraCase], seats: [activeCos] },
          areaWebSeatRef,
        ),
      );
      expect(flagArgOf(areaArgs, "--parent-thread")).toBeUndefined();

      const childArgs = onlySpawn(
        runWake(
          {
            rules: multiRules,
            cases: [areaWebCase, areaInfraCase],
            seats: [activeCos, activeAreaWeb],
          },
          leadSfSeatRef,
        ),
      );
      expect(flagArgOf(childArgs, "--parent-thread")).toBe("thread_area_web");

      for (const standaloneSeat of [leadSfSeatRef, archSfSeatRef] as const) {
        const standaloneArgs = onlySpawn(
          runWake(
            { rules: multiRules, cases: [areaWebCase, areaInfraCase], seats: [activeCos] },
            standaloneSeat,
          ),
        );
        expect(flagArgOf(standaloneArgs, "--parent-thread")).toBeUndefined();
      }
    } finally {
      box.cleanup();
    }
  });
});
