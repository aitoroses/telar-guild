import { describe, expect, it } from "vitest";
type Fields = Readonly<Record<string, unknown>>;
type Row = Readonly<Record<string, unknown>>;
interface Trail {
  readonly open: (id: string, protocol: string, data: Fields, parent?: string | null) => void;
  readonly close: (id: string) => void;
  readonly cancel: (id: string) => void;
  readonly hide: (id: string) => void;
  readonly fact: (id: string, kind: string, caseId: string | null, payload: Fields) => void;
  readonly batch: (id: string, batch: string) => unknown;
  readonly closedCosts: () => readonly Row[];
  readonly investigation: (id: string) => readonly Row[];
}

const project = { project: "alpha", repo: "service", title: "Study" };
const metadata = ["project", "role", "mode", "directed", "proposalCount"] as const;

function world(trail: () => Trail) {
  const t = trail();
  const work = (id: string, seat: string, cases: string[], usd?: number, scope = "turn") =>
    t.fact(id, "work-recorded", null, {
      seat_id: seat,
      cases,
      started_at: new Date(0).toISOString(),
      ended_at: new Date(2000).toISOString(),
      evidence: { readingsScope: scope, readings: usd === undefined ? {} : { usd } },
    });
  const bind = (id: string, seat: string, role: string) =>
    t.fact(id, "seat-bound", null, { seat_id: seat, role });
  const closed = (id: string, protocol: "retro" | "garden", data: Fields = {}, parent = "area") => {
    t.open(id, protocol, { ...project, ...data }, parent);
    t.close(id);
  };
  const expectParity = (ids: readonly string[]) => {
    const rows = t.closedCosts();
    expect(rows.map((row) => row["run"])).toEqual(ids.toSorted().toReversed());
    for (const row of rows) {
      const own = { ...row };
      for (const key of metadata) delete own[key];
      expect(own).toEqual(t.investigation(String(row["run"]))[0]);
    }
    return rows;
  };
  return { ...t, work, bind, closed, expectParity };
}

export const closedInvestigationCostsTests = (trail: () => Trail): void =>
  void describe("closed-investigation-costs", () => {
    it("prices a turn shared by two closed runs in each run without totalling them", () => {
      const t = world(trail);
      t.open("area", "area", {});
      t.closed("garden", "garden");
      t.closed("retro", "retro");
      t.bind("coord", "pool", "chief-of-staff");
      t.work("shared", "pool", ["garden", "retro", "area"], 6);
      t.work("own", "pool", ["garden"], 1);
      const rows = t.expectParity(["retro", "garden"]);
      expect(rows).toMatchObject([
        { run: "retro", turns: 1, sharedTurns: 1, linkedUsd: 2, wholeTurnsUsd: 6 },
        { run: "garden", turns: 2, sharedTurns: 1, linkedUsd: 3, wholeTurnsUsd: 7 },
      ]);
    });

    it("reserves an area-only opening turn for each run that opened in it", () => {
      const t = world(trail);
      t.open("area", "area", {});
      t.fact("answer", "answer-recorded", "area", { role: "chief-of-staff", seat_id: "chief" });
      t.closed("run", "garden");
      t.fact("second", "answer-recorded", "area", { role: "chief-of-staff", seat_id: "peer" });
      t.closed("other", "retro");
      for (const [fact, id, batch] of [
        ["answer", "open-run", "b1"],
        ["second", "open-other", "b2"],
      ] as const) {
        t.batch(fact, batch);
        t.batch(id, batch);
      }
      t.bind("leader", "chief", "chief-of-staff");
      t.bind("follower", "peer", "chief-of-staff");
      t.work("opening", "chief", ["area"], 2);
      t.work("different", "peer", ["area", "other"], 60);
      expect(t.expectParity(["run", "other"])).toMatchObject([
        { run: "run", turns: 1, sharedTurns: 1, linkedUsd: null, wholeTurnsUsd: 2, chiefUsd: 2 },
        { run: "other", turns: 1, sharedTurns: 1, linkedUsd: 30, wholeTurnsUsd: 60 },
      ]);
      t.work("ambiguous", "chief", ["area"], 4);
      expect(t.expectParity(["run", "other"])).toMatchObject([
        { run: "run", turns: 0, wholeTurnsUsd: null, chiefUsd: null },
        { run: "other", turns: 1 },
      ]);
    });

    it("matches linked, replaced and ambiguous openings and unknown prices", () => {
      const t = world(trail);
      t.open("area", "area", {});
      t.closed("run", "garden");
      t.open("brief", "conversation", { improvementRun: "run" }, "area");
      t.open("check", "clarity", {}, "brief");
      t.open("change", "improvement", { run: "run" }, "area");
      t.open("first", "outcome", project, "change");
      t.cancel("first");
      t.open(
        "second",
        "outcome",
        { ...project, partReplacements: [{ part: "part", by: "new" }] },
        "change",
      );
      t.open("part", "outcome", project, "second");
      t.open("new", "outcome", project, "area");
      t.closed("other", "retro");
      t.bind("coord", "pool", "chief-of-staff");
      t.work("shared", "pool", ["area", "run", "brief", "first"], 4);
      t.bind("build", "pool", "builder");
      t.work("approve", "pool", ["check"], 1);
      t.work("correct", "pool", ["second", "new"], 2);
      t.work("another", "pool", ["area"], 100);
      t.bind("research", "pool", "gardener");
      t.work("unpriced", "pool", ["other", "change"]);
      const rows = t.expectParity(["run", "other"]);
      expect(rows).toMatchObject([
        { run: "run", turns: 4, unknownTurns: 1, linkedUsd: 6, chiefUsd: 4, otherUsd: 3 },
        { run: "other", turns: 1, unknownTurns: 1, linkedUsd: null, wholeTurnsUsd: null },
      ]);
    });

    it("leaves a cumulative reading unpriced instead of summing it", () => {
      const t = world(trail);
      t.open("area", "area", {});
      t.closed("run", "garden");
      t.bind("analyst", "reader", "gardener");
      t.work("total", "reader", ["run"], 9, "cumulative");
      t.work("turn", "reader", ["run"], 1);
      expect(t.expectParity(["run"])).toMatchObject([
        { turns: 2, unknownTurns: 1, linkedUsd: 1, wholeTurnsUsd: 1, investigatorUsd: null },
      ]);
    });

    it("keeps null for no work and zero for a free turn", () => {
      const t = world(trail);
      t.open("area", "area", {});
      t.closed("idle", "garden");
      t.closed("free", "retro");
      t.bind("analyst", "reader", "retro");
      t.work("zero", "reader", ["free"], 0);
      expect(t.expectParity(["idle", "free"])).toMatchObject([
        { run: "idle", turns: 0, linkedUsd: null, wholeTurnsUsd: null, investigatorUsd: null },
        { run: "free", turns: 1, linkedUsd: 0, wholeTurnsUsd: 0, investigatorUsd: 0 },
      ]);
    });

    it("separates a clean report from a declined proposal and names project, role, mode and directed", () => {
      const t = world(trail);
      t.open("area", "area", {});
      t.closed("clean", "garden", { mode: "challenge", directed: true, proposals: [] });
      t.closed("declined", "retro", { mode: "retro", directed: false, proposals: [{ key: "a" }] });
      t.closed("unrecorded", "retro");
      expect(t.expectParity(["clean", "declined", "unrecorded"])).toMatchObject([
        {
          run: "unrecorded",
          project: "alpha",
          role: "retro",
          mode: null,
          directed: null,
          proposalCount: null,
        },
        { run: "declined", role: "retro", mode: "retro", directed: 0, proposalCount: 1 },
        { run: "clean", role: "gardener", mode: "challenge", directed: 1, proposalCount: 0 },
      ]);
    });

    it("lists only visible closed runs: not open, cancelled or hidden", () => {
      const t = world(trail);
      t.open("area", "area", {});
      t.closed("kept", "garden");
      t.open("open", "retro", project, "area");
      t.open("withdrawn", "garden", project, "area");
      t.cancel("withdrawn");
      t.bind("coord", "pool", "chief-of-staff");
      t.work("hidden", "pool", ["secret", "kept"], 2);
      t.expectParity(["kept"]);
    });

    it("shows a reader who sees only some runs the same rows as the individual view", () => {
      const t = world(trail);
      t.open("area", "area", {});
      t.closed("seen", "garden");
      t.closed("hidden", "retro");
      t.closed("also", "garden");
      t.open("brief", "conversation", { improvementRun: "hidden" }, "area");
      t.bind("coord", "pool", "chief-of-staff");
      t.work("all", "pool", ["seen", "hidden", "also", "brief"], 8);
      t.work("own", "pool", ["seen"], 1);
      const full = t.expectParity(["seen", "hidden", "also"]);
      expect(full).toMatchObject([
        { run: "seen", linkedUsd: 3, wholeTurnsUsd: 9 },
        { run: "hidden", linkedUsd: 4, wholeTurnsUsd: 8 },
        { run: "also", linkedUsd: 2, wholeTurnsUsd: 8 },
      ]);
      t.hide("hidden");
      t.hide("brief");
      expect(t.expectParity(["seen", "also"])).toMatchObject([
        { run: "seen", linkedUsd: 3, wholeTurnsUsd: 9 },
        { run: "also", linkedUsd: 2, wholeTurnsUsd: 8 },
      ]);
      expect(t.investigation("hidden")).toEqual([]);
    });
  });
