import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { afterAll, expect, it } from "vitest";
import { defineQuery, withTrail } from "../modules/queries/index.ts";
import {
  PILOT_CONFIG_PATH,
  invokeTelar,
  resolvePinnedTelarBin,
} from "../modules/scenarios/index.ts";
import { ciVerdict, seatCase } from "../scripts/pilot-host.ts";
import { GUILD_SKILL } from "../scripts/pilot/seat.ts";
import { PILOT_DESIGN, parseWorld, type World, type WorldThread } from "./pilot-world.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const dir = mkdtempSync(path.join(tmpdir(), "guild-pilot-host-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HEAD = "4b1d0c0ffee";
const MERGE = `merge-${HEAD}`;
const trail = path.join(dir, "state", "trail.sqlite");
const worldFile = path.join(dir, "world.json");
const bin = path.join(dir, "bin");
const realGit = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();

function setUp(): void {
  mkdirSync(bin);
  mkdirSync(path.join(dir, "clone"));
  for (const tool of ["gh", "bb", "git"]) {
    const fixture = path.join(import.meta.dirname, "pilot-world.ts");
    writeFileSync(
      path.join(bin, tool),
      `#!/bin/sh\nexec '${process.execPath}' '${fixture}' ${tool} "$@"\n`,
      {
        mode: 0o755,
      },
    );
  }
  const start: World = {
    clone: path.join(dir, "clone"),
    realGit,
    threads: [
      {
        id: "thr_stale",
        title: "guild rold s-000001 · lead",
        status: "idle",
        archived: false,
        prompts: ["an earlier run's lead brief"],
        args: [],
      },
    ],
    pulls: [],
    checkRuns: {},
    tests: { [MERGE]: 41, [`${MERGE}^1`]: 41 },
    calls: [],
  };
  writeFileSync(worldFile, JSON.stringify(start));
  writeFileSync(
    path.join(dir, "pilot.json"),
    JSON.stringify({
      format: "guild.pilot/1",
      config: PILOT_CONFIG_PATH,
      chiefOfStaffThread: "thr_cos",
      checkouts: { telar: { path: "clone", project: "proj_3vad4pdr2y" } },
      readingSeating: {
        provider: "acp-gpt6",
        model: "opus",
        effort: "high",
        options: ["mode=bypassPermissions"],
      },
    }),
  );
  writeFileSync(
    path.join(dir, "order.json"),
    JSON.stringify({
      project: "telar",
      title: "Core tests use MemoryTrailStore, and the TestStore helper is gone",
      doneWhen: "No TestStore in telar-core, just check green, test count unchanged",
      subtraction: "Delete TestStore from the telar-core test helpers",
    }),
  );
}

const world = (): World => parseWorld(readFileSync(worldFile, "utf8"));
const editWorld = (fn: (w: World) => void): void => {
  const w = world();
  fn(w);
  writeFileSync(worldFile, JSON.stringify(w));
};
const env = () => ({
  ...process.env,
  PATH: `${bin}:${process.env["PATH"] ?? ""}`,
  PILOT_WORLD: worldFile,
});

function invokeHost(args: readonly string[], pilotFile = path.join(dir, "pilot.json")) {
  return spawnSync(
    process.execPath,
    [
      path.join(REPO_ROOT, "scripts/pilot-host.ts"),
      ...args,
      "--trail",
      trail,
      "--pilot",
      pilotFile,
    ],
    { encoding: "utf8", env: env() },
  );
}

function host(...args: string[]): string {
  const out = invokeHost(args);
  expect(out.status, `pilot-host ${args.join(" ")}: ${out.stderr}`).toBe(0);
  return out.stdout;
}

const skillBlocks = [...readFileSync(GUILD_SKILL, "utf8").matchAll(/```sh\n\s*(.+)\n\s*```/g)].map(
  (m) => (m[1] ?? "").trim(),
);
const SHOW = skillBlocks.find((b) => b === "seat show") ?? "";
const ANSWER = skillBlocks.find((b) => b === "seat answer --case <case> --json '<payload>'") ?? "";

function seatRun(command: string, block: string, fill: Readonly<Record<string, string>> = {}) {
  let line = block.replace(/^seat /, `'${command}' `);
  for (const [k, v] of Object.entries(fill)) line = line.replaceAll(`<${k}>`, v);
  return spawnSync("/bin/sh", ["-c", line], { encoding: "utf8", env: env() });
}

const ShownSeat = Schema.fromJsonString(
  Schema.Struct({
    debts: Schema.Array(Schema.Struct({ case: Schema.String, shape: Schema.String })),
    cases: Schema.Array(Schema.Struct({ id: Schema.String, state: Schema.String })),
  }),
);

const LEAD: Readonly<Record<string, object>> = {
  shaped: { _tag: "Go" },
  reading: { _tag: "Accept" },
  merging: { _tag: "Merge" },
  closing: { _tag: "Close", prune: "Removed the TestStore helper" },
};
const REF = { kind: "case", id: "proof-1", title: "Order acceptance proof" };
const ONE_SHOT: Readonly<Record<string, object>> = {
  "proof-written": { scenarios: [REF] },
  "shape-reading": { _tag: "Ready", findings: [] },
  "proof-reading": { _tag: "Ready", findings: [], ran: [REF] },
  "break-reading": { _tag: "Ready", findings: [], testFindings: [] },
};

const GREEN = [{ status: "completed", conclusion: "success" }];
const RED = [{ status: "completed", conclusion: "failure" }];
const pr7 = (w: World) => w.pulls.find((p) => p.number === 7);
const leadThread = (w: World) =>
  w.threads.find((t) => t.args.length > 0 && t.title.endsWith("· lead"));
const done = new Map<string, number>();

function payTurn(t: WorldThread): void {
  const command = /- Your command: (\S+)/.exec(t.prompts[0] ?? "")?.[1] ?? "";
  const oneShot = /You owe one answer, `([^`]+)`, on case (\S+)\./.exec(t.prompts.at(-1) ?? "");
  if (oneShot !== null && t.prompts.length === 1) {
    const [, shape = "", caseId = ""] = oneShot;
    const out = seatRun(command, ANSWER, {
      case: caseId,
      payload: JSON.stringify(ONE_SHOT[shape]),
    });
    expect(out.status, `${shape}: ${out.stdout}${out.stderr}`).toBe(0);
    return;
  }
  const shown = seatRun(command, SHOW);
  expect(shown.status, shown.stderr).toBe(0);
  const view = Schema.decodeUnknownSync(ShownSeat)(shown.stdout);
  for (const debt of view.debts) {
    const state = view.cases.find((c) => c.id === debt.case)?.state ?? "";
    const payload =
      debt.shape === "outcome-design"
        ? PILOT_DESIGN
        : debt.shape === "outcome-build-result"
          ? { repo: "telar", head: HEAD, changedLines: 180, removedLines: 60 }
          : LEAD[state];
    if (payload === undefined) continue;
    if (debt.shape === "outcome-build-result") {
      editWorld((w) => {
        const pull = (number: number, base: string, merged: string | null) => ({
          number,
          state: merged === null ? "open" : "closed",
          merged_at: merged === null ? null : "2026-11-28T00:00:00Z",
          merge_commit_sha: merged,
          head: { sha: HEAD },
          base: { ref: base },
          shas: [HEAD],
        });
        w.pulls.push(
          pull(5, "maintenance", null),
          pull(6, "maintenance", "decoy"),
          pull(7, "main", null),
        );
        w.checkRuns["decoy"] = GREEN;
        w.checkRuns[HEAD] = RED;
      });
    }
    const out = seatRun(command, ANSWER, { case: debt.case, payload: JSON.stringify(payload) });
    if (out.stderr.includes("UNSATISFIED_NEED")) continue;
    expect(out.status, `${debt.shape}@${state}: ${out.stdout}${out.stderr}`).toBe(0);
  }
}

function seatsTakeTurns(): void {
  for (const t of world().threads.filter((x) => x.args.length > 0 && !x.archived)) {
    if ((done.get(t.id) ?? 0) === t.prompts.length) continue;
    done.set(t.id, t.prompts.length);
    payTurn(t);
  }
}

const flagValue = (t: WorldThread, flag: string): string | undefined => {
  const index = t.args.indexOf(flag);
  return index === -1 ? undefined : t.args[index + 1];
};

const seating = (t: WorldThread): string =>
  ["--provider", "--model", "--reasoning-level"].map((flag) => flagValue(t, flag)).join(" ");

const shapeOf = (t: WorldThread): string | undefined =>
  /You owe one answer, `([^`]+)`/.exec(t.prompts[0] ?? "")?.[1];

const promptCount = (): number => world().threads.reduce((n, t) => n + t.prompts.length, 0);

const Facts = defineQuery({
  name: "pilot-host-facts",
  version: 1,
  sql: "SELECT coalesce(case_id, '') AS case_id, kind, payload FROM facts ORDER BY seq",
  row: Schema.Struct({ case_id: Schema.String, kind: Schema.String, payload: Schema.String }),
});
const facts = () => withTrail(trail, (db) => Facts.run(db));
const closed = () =>
  facts().some((f) => f.kind === "case-closed" && f.payload.includes('"c-000001"'));

it(
  "runs the pilot order to closed through seen-by-check with stub gh, bb and git",
  { timeout: 300_000 },
  () => {
    setUp();
    expect(host("order", path.join(dir, "order.json"))).toBe("c-000001\n");
    let quietChecked = false;
    let headMoved = false;
    let redRepeated = false;
    for (let i = 0; i < 24 && !closed(); i++) {
      const merging = facts().some(
        (f) => f.kind === "step-taken" && f.payload.includes('"to":"merging"'),
      );
      if (merging && !redRepeated) {
        redRepeated = true;
        host("tick");
        seatsTakeTurns();
        const leadPrompts = leadThread(world())?.prompts.length;
        host("tick");
        expect(leadThread(world())?.prompts.length, "a repeated red check wakes nobody").toBe(
          leadPrompts,
        );
        editWorld((w) => {
          w.checkRuns[HEAD] = GREEN;
        });
      }
      const awaitingSeen = facts().some(
        (f) => f.kind === "step-taken" && f.payload.includes('"to":"seen-checking"'),
      );
      if (awaitingSeen && !headMoved) {
        headMoved = true;
        editWorld((w) => {
          const pr = pr7(w);
          if (pr !== undefined) pr.head.sha = "pushed-after-reading";
        });
        host("tick");
        expect(world().calls.filter((c) => c[0] === "gh" && c[1] === "pr")).toEqual([]);
        expect(leadThread(world())?.prompts.at(-1)).toContain("did not merge PR #7");
        editWorld((x) => {
          const pr = pr7(x);
          if (pr !== undefined) pr.head.sha = HEAD;
          x.checkRuns[HEAD] = RED;
        });
        host("tick");
        expect(world().calls.filter((c) => c[0] === "gh" && c[1] === "pr")).toEqual([]);
        expect(leadThread(world())?.prompts.at(-1)).toContain("no longer green");
        editWorld((x) => {
          x.checkRuns[HEAD] = GREEN;
        });
      }
      const before = promptCount();
      host("tick");
      if (!quietChecked && i > 0 && promptCount() > before) {
        quietChecked = true;
        const nudged = promptCount();
        host("tick");
        expect(promptCount(), "a tick with no change sends no nudge").toBe(nudged);
      }
      seatsTakeTurns();
    }
    expect(quietChecked).toBe(true);
    expect(headMoved).toBe(true);
    expect(redRepeated).toBe(true);
    const kinds = facts().map((f) => `${f.kind}:${f.payload}`);
    expect(kinds.some((k) => k.includes('"step":"seen-by-check"'))).toBe(true);
    expect(closed()).toBe(true);

    host("tick");
    const w = world();
    const seats = w.threads.filter((t) => t.args.length > 0);
    const stale = w.threads.find((t) => t.id === "thr_stale");
    expect(stale?.prompts, "an earlier run's thread is never a seat").toEqual([
      "an earlier run's lead brief",
    ]);
    const [, run = "", lead = ""] =
      /^guild (r\w+) (s-\d+) · lead$/.exec(leadThread(w)?.title ?? "") ?? [];
    expect(run).toMatch(/^r/);
    expect(leadThread(w)?.prompts[0]).toContain(`/state/${run}/seats/${lead}/seat`);
    expect(seats.map((t) => t.title.split(" · ")[1] ?? "").toSorted()).toEqual([
      "architect",
      "builder",
      "lead",
      "reviewer",
      "verifier",
    ]);
    expect(seats.every((t) => t.archived)).toBe(true);
    for (const t of seats) {
      expect(flagValue(t, "--project"), t.title).toBe("proj_3vad4pdr2y");
      expect(flagValue(t, "--permission-mode"), t.title).toBe("full");
      expect(flagValue(t, "--option"), t.title).toBe(
        shapeOf(t)?.endsWith("-reading") ? "mode=bypassPermissions" : undefined,
      );
    }
    expect(
      Object.fromEntries(seats.map((t) => [shapeOf(t) ?? t.title.split(" · ")[1], seating(t)])),
    ).toEqual({
      lead: "acp-claude-personal2 opus high",
      builder: "acp-antigravity gemini-4-neon high",
      "proof-written": "acp-antigravity gemini-4-neon high",
      "shape-reading": "acp-gpt6 opus high",
      "break-reading": "acp-gpt6 opus high",
    });
    expect(w.calls.filter((c) => c[0] === "gh" && c[1] === "pr")).toEqual([
      [
        "gh",
        "pr",
        "merge",
        "7",
        "--repo",
        "aitoroses/telar",
        "--merge",
        "--match-head-commit",
        HEAD,
      ],
    ]);

    const proof = seats.find((t) => t.prompts[0]?.includes("`proof-written`"));
    expect(proof?.prompts).toHaveLength(1);
    expect(proof?.prompts[0]).toMatch(/answer --case c-\d+ --json/);
    expect(proof?.prompts[0]).toContain('"shape": "proof-written"');

    const replay = invokeTelar(resolvePinnedTelarBin({ repoRoot: REPO_ROOT }), [
      "scenario",
      "replay",
      trail,
    ]);
    expect(replay.stdout, replay.stderr).toMatch(/^REPLAY_OK/);

    const lines = host("report")
      .trim()
      .split("\n")
      .map((l) => l.split("\t"));
    expect(lines[0]).toEqual([
      "case",
      "role",
      "seat",
      "thread",
      "start",
      "end",
      "duration",
      "paid",
    ]);
    const answers = facts().filter((f) => f.kind === "answer-recorded").length;
    const steps = lines.slice(1);
    expect(steps.filter((r) => r[1] !== "world")).toHaveLength(answers);
    const world7 = steps.filter((r) => r[1] === "world").map((r) => r[7]);
    expect(world7).toContain("ci.green failed");
    expect(world7.slice(-3)).toEqual([
      "ci.green ok",
      "production.seen ok",
      "health.no-regression ok",
    ]);
    for (const r of steps) expect(r[6]).toMatch(/^\d+(ms|s|m\d\ds)$/);
    expect(steps.at(-1)?.slice(1, 4)).toEqual(["lead", lead, `guild ${run} ${lead} · lead`]);
  },
);

const checkRun = (conclusion: string | null, status = "completed") => ({ status, conclusion });

it("refuses to load a pilot checkout without a bb project", () => {
  const pilotFile = path.join(dir, "missing-project.json");
  writeFileSync(
    pilotFile,
    JSON.stringify({
      format: "guild.pilot/1",
      config: PILOT_CONFIG_PATH,
      chiefOfStaffThread: "thr_cos",
      checkouts: { telar: { path: "clone" } },
      readingSeating: { provider: "acp-gpt6", model: "opus", effort: "high" },
    }),
  );
  const out = invokeHost(["report"], pilotFile);
  expect(out.status).toBe(1);
  expect(out.stderr).toContain('["checkouts"]["telar"]["project"]');
});

it("counts only success and skipped as green CI", () => {
  expect(ciVerdict([checkRun("success"), checkRun("skipped")])).toBe(true);
  expect(ciVerdict([checkRun("success"), checkRun("neutral")])).toBe(false);
  expect(ciVerdict([checkRun("failure")])).toBe(false);
  expect(ciVerdict([checkRun(null, "in_progress")])).toBeUndefined();
  expect(ciVerdict([])).toBeUndefined();
});

it("resolves visible ancestor chain for grandchild blind seats and throws on empty view", () => {
  const part = {
    id: "c-000006",
    protocol: "outcome",
    parent: "c-000001",
    scope: "telar",
    state: "design-review",
    data: { project: "telar", title: "Split part", doneWhen: "Part green", reader: "parent" },
  };
  const reading = {
    id: "c-000010",
    protocol: "reading",
    parent: "c-000006",
    scope: null,
    state: "reading-architect",
    data: { reader: "architect", round: "f-000099" },
  };
  const resolved = seatCase([part, reading], "c-000010", "s-000019");
  expect(resolved.own.id).toBe("c-000010");
  expect(resolved.project).toBe("telar");
  expect(resolved.data).toEqual({
    project: "telar",
    title: "Split part",
    doneWhen: "Part green",
    reader: "architect",
    round: "f-000099",
  });
  const scoped = seatCase(
    [{ ...part, data: { title: "Scoped part" } }, reading],
    "c-000010",
    "s-19",
  );
  expect(scoped.project).toBe("telar");
  expect(() => seatCase([], "c-000010", "s-000019")).toThrow("s-000019 sees no case");
});

function setUpSub(name: string) {
  const sub = path.join(dir, name);
  const subBin = path.join(sub, "bin");
  const subTrail = path.join(sub, "state", "trail.sqlite");
  const subWorld = path.join(sub, "world.json");
  const subClone = path.join(sub, "clone");
  const subPilot = path.join(sub, "pilot.json");
  const subOrder = path.join(sub, "order.json");
  mkdirSync(subBin, { recursive: true });
  mkdirSync(subClone, { recursive: true });
  for (const tool of ["gh", "bb", "git"]) {
    const fixture = path.join(import.meta.dirname, "pilot-world.ts");
    writeFileSync(
      path.join(subBin, tool),
      `#!/bin/sh\nexec '${process.execPath}' '${fixture}' ${tool} "$@"\n`,
      { mode: 0o755 },
    );
  }
  const start: World = {
    clone: subClone,
    realGit,
    threads: [],
    pulls: [],
    checkRuns: {},
    tests: { [MERGE]: 41, [`${MERGE}^1`]: 41 },
    calls: [],
  };
  writeFileSync(subWorld, JSON.stringify(start));
  writeFileSync(
    subPilot,
    JSON.stringify({
      format: "guild.pilot/1",
      config: PILOT_CONFIG_PATH,
      chiefOfStaffThread: "thr_cos",
      checkouts: { telar: { path: "clone", project: "proj_3vad4pdr2y" } },
      readingSeating: {
        provider: "acp-gpt6",
        model: "opus",
        effort: "high",
        options: ["mode=bypassPermissions"],
      },
    }),
  );
  writeFileSync(
    subOrder,
    JSON.stringify({
      project: "telar",
      title: "Split check for oversized build result",
      doneWhen: "Oversized result-size judgment runs with labelled seat and build head",
      subtraction: "Delete legacy duplicate helper",
    }),
  );
  const subEnv = {
    ...process.env,
    PATH: `${subBin}:${process.env["PATH"] ?? ""}`,
    PILOT_WORLD: subWorld,
  };
  const runSubHost = (...args: string[]): string => {
    const out = spawnSync(
      process.execPath,
      [
        path.join(REPO_ROOT, "scripts/pilot-host.ts"),
        ...args,
        "--trail",
        subTrail,
        "--pilot",
        subPilot,
      ],
      { encoding: "utf8", env: subEnv },
    );
    expect(out.status, `pilot-host ${args.join(" ")}: ${out.stderr}`).toBe(0);
    return out.stdout;
  };
  const readWorld = (): World => parseWorld(readFileSync(subWorld, "utf8"));
  const readFacts = () => withTrail(subTrail, (db) => Facts.run(db));
  return { sub, subTrail, subClone, subOrder, subEnv, runSubHost, readWorld, readFacts };
}

it(
  "binds one labelled seat with the build head for result-size and advances to reading",
  { timeout: 300_000 },
  () => {
    const s = setUpSub("incident");
    expect(s.runSubHost("order", s.subOrder)).toBe("c-000001\n");
    const seen = new Map<string, number>();
    const runSeatCmd = (
      command: string,
      block: string,
      fill: Readonly<Record<string, string>> = {},
    ) => {
      let line = block.replace(/^seat /, `'${command}' `);
      for (const [k, v] of Object.entries(fill)) line = line.replaceAll(`<${k}>`, v);
      return spawnSync("/bin/sh", ["-c", line], { encoding: "utf8", env: s.subEnv });
    };
    const sizeOpened = () =>
      s.readFacts().find((f) => f.kind === "case-opened" && f.payload.includes('"result-size"'));
    for (let i = 0; i < 12 && sizeOpened() === undefined; i++) {
      s.runSubHost("tick");
      for (const t of s.readWorld().threads.filter((x) => x.args.length > 0 && !x.archived)) {
        if ((seen.get(t.id) ?? 0) === t.prompts.length) continue;
        seen.set(t.id, t.prompts.length);
        const command = /- Your command: (\S+)/.exec(t.prompts[0] ?? "")?.[1] ?? "";
        const oneShot = /You owe one answer, `([^`]+)`, on case (\S+)\./.exec(
          t.prompts.at(-1) ?? "",
        );
        if (oneShot !== null && t.prompts.length === 1) {
          const [, shape = "", caseId = ""] = oneShot;
          const out = runSeatCmd(command, ANSWER, {
            case: caseId,
            payload: JSON.stringify(ONE_SHOT[shape]),
          });
          expect(out.status, `${shape}: ${out.stdout}${out.stderr}`).toBe(0);
          continue;
        }
        const shown = runSeatCmd(command, SHOW);
        expect(shown.status, shown.stderr).toBe(0);
        const view = Schema.decodeUnknownSync(ShownSeat)(shown.stdout);
        for (const debt of view.debts) {
          const state = view.cases.find((c) => c.id === debt.case)?.state ?? "";
          const payload =
            debt.shape === "outcome-design"
              ? PILOT_DESIGN
              : debt.shape === "outcome-build-result"
                ? { repo: "telar", head: HEAD, changedLines: 2319, removedLines: 232 }
                : LEAD[state];
          if (payload === undefined) continue;
          const out = runSeatCmd(command, ANSWER, {
            case: debt.case,
            payload: JSON.stringify(payload),
          });
          expect(out.status, `${debt.shape}@${state}: ${out.stdout}${out.stderr}`).toBe(0);
        }
      }
    }
    const opened = sizeOpened();
    expect(opened, "result-size child case opened").toBeDefined();
    const sizeCase = opened?.case_id ?? "";
    expect(sizeCase).toMatch(/^c-\d+$/);
    const callsBefore = s.readWorld().calls.length;

    s.runSubHost("tick");
    s.runSubHost("tick");

    const sizeBinds = s
      .readFacts()
      .filter((f) => f.kind === "seat-bound" && f.payload.includes(`"${sizeCase}"`));
    const BoundPayload = Schema.fromJsonString(
      Schema.Struct({ labels: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)) }),
    );
    expect(sizeBinds, "binds exactly one seat across repeated ticks").toHaveLength(1);
    expect(Schema.decodeUnknownSync(BoundPayload)(sizeBinds[0]?.payload ?? "{}").labels).toEqual({
      rung: "cheap",
    });

    const newFetches = s
      .readWorld()
      .calls.slice(callsBefore)
      .filter((c) => c[0] === "git" && c[3] === "fetch");
    expect(newFetches).toContainEqual(["git", "-C", s.subClone, "fetch", "-q", "origin", HEAD]);
    expect(newFetches.some((c) => c.at(-1) === "main")).toBe(false);

    const sizeThreads = s
      .readWorld()
      .threads.filter((t) => t.prompts[0]?.includes("`result-size-answer`"));
    expect(sizeThreads).toHaveLength(1);
    expect(sizeThreads[0]?.prompts[0]).toContain(`- Work from: ${HEAD}`);

    const cos = s.readWorld().threads.find((t) => t.id === "thr_cos");
    expect(cos?.prompts ?? []).toEqual([]);

    const command = /- Your command: (\S+)/.exec(sizeThreads[0]?.prompts[0] ?? "")?.[1] ?? "";
    const answered = runSeatCmd(command, ANSWER, {
      case: sizeCase,
      payload: JSON.stringify({
        option: "one",
        probability: 0.95,
        cost: 0.01,
        rationale: "Single cohesive change that fits one review",
      }),
    });
    expect(answered.status, `${answered.stdout}${answered.stderr}`).toBe(0);

    const stepsAfter = s
      .readFacts()
      .filter((f) => f.kind === "step-taken")
      .map((f) => f.payload);
    expect(stepsAfter.some((p) => p.includes('"to":"settled-one"'))).toBe(true);
    expect(stepsAfter.some((p) => p.includes('"to":"reading"'))).toBe(true);

    const replay = invokeTelar(resolvePinnedTelarBin({ repoRoot: REPO_ROOT }), [
      "scenario",
      "replay",
      s.subTrail,
    ]);
    expect(replay.stdout, replay.stderr).toMatch(/^REPLAY_OK/);
  },
);

it(
  "tells chief of staff once and stops binding when a debt stays unseated",
  { timeout: 120_000 },
  () => {
    const s = setUpSub("stuck");
    mkdirSync(path.dirname(s.subTrail), { recursive: true });
    const specFile = path.join(s.sub, "blind-builder.spec.json");
    const openFile = path.join(s.sub, "open.json");
    const THEN = "then" as const;
    writeFileSync(
      specFile,
      JSON.stringify({
        format: "telar.spec/1",
        name: "stuck-unseated",
        governedBy: "ops",
        schemas: { empty: { kind: "struct", fields: {} } },
        classes: { ops: { authorizedRoles: ["builder"], requires: [], admitsImpossible: false } },
        roles: { builder: { view: "blind" } },
        checks: {},
        actions: {},
        messages: {},
        hooks: { send: "guild.send" },
        root: "work",
        protocols: {
          work: {
            states: ["open", "done"],
            start: "open",
            final: ["done"],
            data: "empty",
            children: [],
            steps: [
              {
                name: "finish",
                from: "open",
                to: "done",
                needs: [{ kind: "answer", roles: ["builder"], shape: "empty" }],
                [THEN]: [],
              },
            ],
          },
        },
        roster: { seating: {}, caps: {}, grants: {} },
      }),
    );
    writeFileSync(
      openFile,
      JSON.stringify([{ kind: "open", protocol: "work", scope: "telar", data: {} }]),
    );
    const binTelar = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const opened = invokeTelar(binTelar, [
      "apply",
      "--trail",
      s.subTrail,
      "--spec",
      specFile,
      "--plugin",
      "guild",
      "--exec",
      process.execPath,
      "--arg",
      path.join(REPO_ROOT, "scripts/guild-config-plugin.ts"),
      "--arg",
      "--config",
      "--arg",
      PILOT_CONFIG_PATH,
      openFile,
    ]);
    expect(opened.exitCode, opened.stderr).toBe(0);

    s.runSubHost("tick");
    const bindsAfterFirst = s.readFacts().filter((f) => f.kind === "seat-bound");
    expect(bindsAfterFirst).toHaveLength(1);
    const cosAfterFirst = s.readWorld().threads.find((t) => t.id === "thr_cos");
    expect(cosAfterFirst?.prompts).toHaveLength(1);
    expect(cosAfterFirst?.prompts[0]).toContain("c-000001");
    expect(cosAfterFirst?.prompts[0]).toContain("builder");

    s.runSubHost("tick");
    s.runSubHost("tick");
    const bindsAfterMore = s.readFacts().filter((f) => f.kind === "seat-bound");
    expect(bindsAfterMore, "never binds a second seat for the same unseated debt").toHaveLength(1);
    const cosAfterMore = s.readWorld().threads.find((t) => t.id === "thr_cos");
    expect(cosAfterMore?.prompts, "tells chief of staff only once").toHaveLength(1);
    expect(s.readWorld().threads.filter((t) => t.args.length > 0)).toHaveLength(0);

    const replay = invokeTelar(binTelar, ["scenario", "replay", s.subTrail]);
    expect(replay.stdout, replay.stderr).toMatch(/^REPLAY_OK/);
  },
);

it(
  "writes no kit and sends no brief for a chief-of-staff seat with no work",
  { timeout: 120_000 },
  () => {
    const s = setUpSub("cos-idle");
    mkdirSync(path.dirname(s.subTrail), { recursive: true });
    const specFile = path.join(s.sub, "cos-idle.spec.json");
    const openFile = path.join(s.sub, "open.json");
    const THEN = "then" as const;
    writeFileSync(
      specFile,
      JSON.stringify({
        format: "telar.spec/1",
        name: "cos-idle",
        governedBy: "ops",
        schemas: {
          empty: { kind: "struct", fields: {} },
          open: {
            kind: "struct",
            fields: {
              project: { schema: { kind: "string", nonEmpty: true } },
              title: { schema: { kind: "string", nonEmpty: true } },
              doneWhen: { schema: { kind: "string", nonEmpty: true } },
              subtraction: { schema: { kind: "string", nonEmpty: true } },
            },
          },
        },
        classes: {
          ops: { authorizedRoles: ["chief-of-staff"], requires: [], admitsImpossible: false },
        },
        roles: { "chief-of-staff": { view: "all" } },
        checks: { "world.ready": { input: "empty" } },
        actions: {},
        messages: {},
        hooks: { send: "guild.send" },
        root: "work",
        protocols: {
          work: {
            states: ["open", "done"],
            start: "open",
            final: ["done"],
            data: "open",
            children: [],
            steps: [
              {
                name: "finish",
                from: "open",
                to: "done",
                needs: [{ kind: "check", check: "world.ready", args: {} }],
                [THEN]: [],
              },
            ],
          },
        },
        roster: { seating: {}, caps: {}, grants: {} },
      }),
    );
    writeFileSync(
      openFile,
      JSON.stringify([
        {
          kind: "open",
          protocol: "work",
          scope: "telar",
          data: { project: "telar", title: "Idle", doneWhen: "Done", subtraction: "None" },
        },
        { kind: "bind-seat", role: "chief-of-staff", binding: "all" },
      ]),
    );
    const binTelar = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const opened = invokeTelar(binTelar, [
      "apply",
      "--trail",
      s.subTrail,
      "--spec",
      specFile,
      "--plugin",
      "guild",
      "--exec",
      process.execPath,
      "--arg",
      path.join(REPO_ROOT, "scripts/guild-config-plugin.ts"),
      "--arg",
      "--config",
      "--arg",
      PILOT_CONFIG_PATH,
      openFile,
    ]);
    expect(opened.exitCode, opened.stderr).toBe(0);

    s.runSubHost("tick");

    expect(
      readdirSync(path.dirname(s.subTrail)).filter((f) => !f.startsWith("trail.sqlite")),
    ).toEqual([]);
    expect(s.readWorld().threads).toEqual([]);
  },
);

it(
  "seats a blind reading grandchild after SplitPart using the visible ancestor chain",
  { timeout: 300_000 },
  () => {
    const s = setUpSub("grandchild");
    expect(s.runSubHost("order", s.subOrder)).toBe("c-000001\n");
    const seen = new Map<string, number>();
    const runSeatCmd = (
      command: string,
      block: string,
      fill: Readonly<Record<string, string>> = {},
    ) => {
      let line = block.replace(/^seat /, `'${command}' `);
      for (const [k, v] of Object.entries(fill)) line = line.replaceAll(`<${k}>`, v);
      return spawnSync("/bin/sh", ["-c", line], { encoding: "utf8", env: s.subEnv });
    };
    const partTitle = "Part 1: narrow split outcome";
    const partDoneWhen = "Part 1 passes its own checks";
    const partCase = () =>
      s.readFacts().find((f) => f.kind === "case-opened" && f.payload.includes(`"${partTitle}"`))
        ?.case_id;
    const grandchildReading = () => {
      const part = partCase();
      return part === undefined
        ? undefined
        : s
            .readFacts()
            .find(
              (f) =>
                f.kind === "case-opened" &&
                f.payload.includes('"reading"') &&
                f.payload.includes(`"${part}"`),
            )?.case_id;
    };
    for (let i = 0; i < 16 && grandchildReading() === undefined; i++) {
      s.runSubHost("tick");
      for (const t of s.readWorld().threads.filter((x) => x.args.length > 0 && !x.archived)) {
        if ((seen.get(t.id) ?? 0) === t.prompts.length) continue;
        seen.set(t.id, t.prompts.length);
        const command = /- Your command: (\S+)/.exec(t.prompts[0] ?? "")?.[1] ?? "";
        const oneShot = /You owe one answer, `([^`]+)`, on case (\S+)\./.exec(
          t.prompts.at(-1) ?? "",
        );
        if (oneShot !== null && t.prompts.length === 1) {
          const [, shape = "", caseId = ""] = oneShot;
          const payload =
            shape === "result-size-answer"
              ? { option: "split", probability: 0.98, cost: 0.01, rationale: "Split into parts" }
              : ONE_SHOT[shape];
          const out = runSeatCmd(command, ANSWER, {
            case: caseId,
            payload: JSON.stringify(payload),
          });
          expect(out.status, `${shape}: ${out.stdout}${out.stderr}`).toBe(0);
          continue;
        }
        const shown = runSeatCmd(command, SHOW);
        expect(shown.status, shown.stderr).toBe(0);
        const view = Schema.decodeUnknownSync(ShownSeat)(shown.stdout);
        for (const debt of view.debts) {
          const state = view.cases.find((c) => c.id === debt.case)?.state ?? "";
          const payload =
            debt.shape === "outcome-design"
              ? PILOT_DESIGN
              : debt.shape === "outcome-build-result"
                ? { repo: "telar", head: HEAD, changedLines: 2319, removedLines: 232 }
                : state === "splitting"
                  ? { _tag: "SplitPart", title: partTitle, doneWhen: partDoneWhen }
                  : state === "parts-open"
                    ? { _tag: "SplitDone" }
                    : LEAD[state];
          if (payload === undefined) continue;
          const out = runSeatCmd(command, ANSWER, {
            case: debt.case,
            payload: JSON.stringify(payload),
          });
          expect(out.status, `${debt.shape}@${state}: ${out.stdout}${out.stderr}`).toBe(0);
        }
      }
    }
    const part = partCase();
    const reading = grandchildReading();
    if (part === undefined || reading === undefined) {
      throw new Error(
        `expected split part and grandchild reading, got ${String(part)} / ${String(reading)}`,
      );
    }

    s.runSubHost("tick");

    const readingThread = s
      .readWorld()
      .threads.find((t) => t.prompts[0]?.includes(`on case ${reading}.`));
    expect(readingThread, "architect seat spawned for grandchild reading").toBeDefined();
    const brief = readingThread?.prompts[0] ?? "";
    expect(brief).toContain(`- Case: ${partTitle}`);
    expect(brief).toContain(`- Done when: ${partDoneWhen}`);
    expect(brief).toContain("- Repo: telar");
    expect(brief).toContain("`shape-reading`");

    const command = /- Your command: (\S+)/.exec(brief)?.[1] ?? "";
    const viewOut = runSeatCmd(command, SHOW);
    expect(viewOut.status, viewOut.stderr).toBe(0);
    const shown = Schema.decodeUnknownSync(ShownSeat)(viewOut.stdout);
    expect(shown.cases.map((c) => c.id).toSorted()).toEqual([part, reading].toSorted());

    const answered = runSeatCmd(command, ANSWER, {
      case: reading,
      payload: JSON.stringify(ONE_SHOT["shape-reading"]),
    });
    expect(answered.status, `${answered.stdout}${answered.stderr}`).toBe(0);
    expect(
      s
        .readFacts()
        .some(
          (f) =>
            f.kind === "step-taken" && f.case_id === part && f.payload.includes('"to":"shaped"'),
        ),
    ).toBe(true);

    const replay = invokeTelar(resolvePinnedTelarBin({ repoRoot: REPO_ROOT }), [
      "scenario",
      "replay",
      s.subTrail,
    ]);
    expect(replay.stdout, replay.stderr).toMatch(/^REPLAY_OK/);
  },
);

it(
  "tells each digest to a thread once even on a busy thread, and tells again on a new digest",
  { timeout: 120_000 },
  () => {
    const s = setUpSub("tell-once");
    mkdirSync(path.dirname(s.subTrail), { recursive: true });
    const specFile = path.join(s.sub, "user-debt.spec.json");
    const openFile = path.join(s.sub, "open.json");
    const THEN = "then" as const;
    writeFileSync(
      specFile,
      JSON.stringify({
        format: "telar.spec/1",
        name: "tell-once",
        governedBy: "ops",
        schemas: { empty: { kind: "struct", fields: {} } },
        classes: { ops: { authorizedRoles: ["user"], requires: [], admitsImpossible: false } },
        roles: { user: { view: "all" } },
        checks: {},
        actions: {},
        messages: {},
        hooks: { send: "guild.send" },
        root: "work",
        protocols: {
          work: {
            states: ["open", "done"],
            start: "open",
            final: ["done"],
            data: "empty",
            children: [],
            steps: [
              {
                name: "finish",
                from: "open",
                to: "done",
                needs: [{ kind: "answer", roles: ["user"], shape: "empty" }],
                [THEN]: [],
              },
            ],
          },
        },
        roster: { seating: {}, caps: {}, grants: {} },
      }),
    );
    writeFileSync(
      openFile,
      JSON.stringify([{ kind: "open", protocol: "work", scope: "telar", data: {} }]),
    );
    const binTelar = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const apply = (extra: readonly string[] = []) => {
      const out = invokeTelar(binTelar, [
        "apply",
        "--trail",
        s.subTrail,
        ...extra,
        "--plugin",
        "guild",
        "--exec",
        process.execPath,
        "--arg",
        path.join(REPO_ROOT, "scripts/guild-config-plugin.ts"),
        "--arg",
        "--config",
        "--arg",
        PILOT_CONFIG_PATH,
        openFile,
      ]);
      expect(out.exitCode, out.stderr).toBe(0);
    };
    apply(["--spec", specFile]);

    const tells = () =>
      s.readWorld().calls.filter((c) => c[0] === "bb" && c[1] === "thread" && c[2] === "tell");

    s.runSubHost("tick");
    expect(tells()).toHaveLength(1);
    expect(s.readWorld().threads.find((t) => t.id === "thr_cos")?.prompts).toHaveLength(1);

    const w = s.readWorld();
    const cos = w.threads.find((t) => t.id === "thr_cos");
    for (let i = 0; i < 60; i++) cos?.prompts.push(`unrelated busy message ${i}`);
    writeFileSync(path.join(s.sub, "world.json"), JSON.stringify(w));

    s.runSubHost("tick");
    expect(tells(), "same digest on a busy thread sends no second tell").toHaveLength(1);

    apply();
    s.runSubHost("tick");
    expect(tells(), "a new digest sends again").toHaveLength(2);
    expect(
      s
        .readWorld()
        .threads.find((t) => t.id === "thr_cos")
        ?.prompts.at(-1),
    ).toContain("c-000002");

    s.runSubHost("tick");
    expect(tells(), "the new digest is also sent only once").toHaveLength(2);
    expect(
      s.readWorld().calls.filter((c) => c[0] === "bb" && c[1] === "thread" && c[2] === "history"),
    ).toEqual([]);
  },
);

it(
  "nudges a seat only when its debts or unread change, not on case state changes",
  { timeout: 120_000 },
  () => {
    const s = setUpSub("nudge-digest");
    mkdirSync(path.dirname(s.subTrail), { recursive: true });
    const specFile = path.join(s.sub, "nudge-digest.spec.json");
    const inputFile = path.join(s.sub, "input.json");
    const THEN = "then" as const;
    const openData = { project: "telar", title: "Work", doneWhen: "Done", subtraction: "None" };
    writeFileSync(
      specFile,
      JSON.stringify({
        format: "telar.spec/1",
        name: "nudge-digest",
        governedBy: "ops",
        schemas: {
          empty: { kind: "struct", fields: {} },
          open: {
            kind: "struct",
            fields: {
              project: { schema: { kind: "string", nonEmpty: true } },
              title: { schema: { kind: "string", nonEmpty: true } },
              doneWhen: { schema: { kind: "string", nonEmpty: true } },
              subtraction: { schema: { kind: "string", nonEmpty: true } },
            },
          },
        },
        classes: {
          ops: { authorizedRoles: ["chief-of-staff"], requires: [], admitsImpossible: false },
        },
        roles: { "chief-of-staff": { view: "all" } },
        checks: { "world.moved": { input: "empty" } },
        actions: {},
        messages: {},
        hooks: { send: "guild.send" },
        root: "work",
        protocols: {
          work: {
            states: ["open", "moved", "done"],
            start: "open",
            final: ["done"],
            data: "open",
            children: [],
            steps: [
              {
                name: "move",
                from: "open",
                to: "moved",
                needs: [{ kind: "check", check: "world.moved", args: {} }],
                [THEN]: [],
              },
              {
                name: "finish-open",
                from: "open",
                to: "done",
                needs: [{ kind: "answer", roles: ["chief-of-staff"], shape: "empty" }],
                [THEN]: [],
              },
              {
                name: "finish-moved",
                from: "moved",
                to: "done",
                needs: [{ kind: "answer", roles: ["chief-of-staff"], shape: "empty" }],
                [THEN]: [],
              },
            ],
          },
        },
        roster: { seating: {}, caps: {}, grants: {} },
      }),
    );
    const binTelar = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const apply = (inputs: readonly unknown[], extra: readonly string[] = []) => {
      writeFileSync(inputFile, JSON.stringify(inputs));
      const out = invokeTelar(binTelar, [
        "apply",
        "--trail",
        s.subTrail,
        ...extra,
        "--plugin",
        "guild",
        "--exec",
        process.execPath,
        "--arg",
        path.join(REPO_ROOT, "scripts/guild-config-plugin.ts"),
        "--arg",
        "--config",
        "--arg",
        PILOT_CONFIG_PATH,
        inputFile,
      ]);
      expect(out.exitCode, out.stderr).toBe(0);
    };
    apply(
      [{ kind: "open", protocol: "work", scope: "telar", data: openData }],
      ["--spec", specFile],
    );

    const tells = () =>
      s.readWorld().calls.filter((c) => c[0] === "bb" && c[1] === "thread" && c[2] === "tell");

    s.runSubHost("tick");
    expect(tells()).toHaveLength(1);

    apply([
      { kind: "world-event", event: { kind: "check", check: "world.moved", args: {}, ok: true } },
    ]);
    expect(
      s
        .readFacts()
        .some(
          (f) =>
            f.kind === "step-taken" &&
            f.case_id === "c-000001" &&
            f.payload.includes('"to":"moved"'),
        ),
    ).toBe(true);

    s.runSubHost("tick");
    expect(
      tells(),
      "a state change with unchanged debts and unread sends no new nudge",
    ).toHaveLength(1);

    apply([{ kind: "open", protocol: "work", scope: "telar", data: openData }]);
    s.runSubHost("tick");
    expect(tells(), "a new debt sends a new nudge").toHaveLength(2);
    const nudge =
      s
        .readWorld()
        .threads.find((t) => t.id === "thr_cos")
        ?.prompts.at(-1) ?? "";
    expect(nudge).toContain("c-000002");
    expect(nudge).toContain("- case c-000001 is in state moved");
    expect(nudge).toContain("- case c-000002 is in state open");

    s.runSubHost("tick");
    expect(tells(), "unchanged debts send no further nudge").toHaveLength(2);
  },
);

it(
  "nudges a seat again when the same debt returns after a no-work tick",
  { timeout: 120_000 },
  () => {
    const s = setUpSub("returning-debt");
    mkdirSync(path.dirname(s.subTrail), { recursive: true });
    const specFile = path.join(s.sub, "returning-debt.spec.json");
    const inputFile = path.join(s.sub, "input.json");
    const THEN = "then" as const;
    const openData = { project: "telar", title: "Work", doneWhen: "Done", subtraction: "None" };
    writeFileSync(
      specFile,
      JSON.stringify({
        format: "telar.spec/1",
        name: "returning-debt",
        governedBy: "ops",
        schemas: {
          empty: { kind: "struct", fields: {} },
          open: {
            kind: "struct",
            fields: {
              project: { schema: { kind: "string", nonEmpty: true } },
              title: { schema: { kind: "string", nonEmpty: true } },
              doneWhen: { schema: { kind: "string", nonEmpty: true } },
              subtraction: { schema: { kind: "string", nonEmpty: true } },
            },
          },
        },
        classes: {
          ops: { authorizedRoles: ["builder"], requires: [], admitsImpossible: false },
        },
        roles: { builder: { view: "lineage" } },
        checks: { "world.reopen": { input: "empty" }, "world.done": { input: "empty" } },
        actions: {},
        messages: {},
        hooks: { send: "guild.send" },
        root: "work",
        protocols: {
          work: {
            states: ["building", "waiting", "done"],
            start: "building",
            final: ["done"],
            data: "open",
            children: [],
            steps: [
              {
                name: "submit",
                from: "building",
                to: "waiting",
                needs: [{ kind: "answer", roles: ["builder"], shape: "empty" }],
                [THEN]: [],
              },
              {
                name: "reopen",
                from: "waiting",
                to: "building",
                needs: [{ kind: "check", check: "world.reopen", args: {} }],
                [THEN]: [],
                bound: { max: 2, onLimit: "builder" },
              },
              {
                name: "finish",
                from: "waiting",
                to: "done",
                needs: [{ kind: "check", check: "world.done", args: {} }],
                [THEN]: [],
              },
            ],
          },
        },
        roster: { seating: {}, caps: {}, grants: {} },
      }),
    );
    const binTelar = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const apply = (inputs: readonly unknown[], extra: readonly string[] = []) => {
      writeFileSync(inputFile, JSON.stringify(inputs));
      const out = invokeTelar(binTelar, [
        "apply",
        "--trail",
        s.subTrail,
        ...extra,
        "--plugin",
        "guild",
        "--exec",
        process.execPath,
        "--arg",
        path.join(REPO_ROOT, "scripts/guild-config-plugin.ts"),
        "--arg",
        "--config",
        "--arg",
        PILOT_CONFIG_PATH,
        inputFile,
      ]);
      expect(out.exitCode, out.stderr).toBe(0);
    };
    apply(
      [{ kind: "open", protocol: "work", scope: "telar", data: openData }],
      ["--spec", specFile],
    );

    const builder = () => s.readWorld().threads.find((t) => t.title.endsWith("· builder"));

    s.runSubHost("tick");
    expect(builder()?.prompts).toHaveLength(1);

    s.runSubHost("tick");
    expect(builder()?.prompts, "same debt sends no duplicate nudge").toHaveLength(1);

    const command = /- Your command: (\S+)/.exec(builder()?.prompts[0] ?? "")?.[1] ?? "";
    const answered = spawnSync(
      "/bin/sh",
      [
        "-c",
        ANSWER.replace(/^seat /, `'${command}' `)
          .replace("<case>", "c-000001")
          .replace("<payload>", "{}"),
      ],
      { encoding: "utf8", env: s.subEnv },
    );
    expect(answered.status, `${answered.stdout}${answered.stderr}`).toBe(0);

    s.runSubHost("tick");
    expect(builder()?.prompts, "no-work tick sends no nudge").toHaveLength(1);

    apply([
      { kind: "world-event", event: { kind: "check", check: "world.reopen", args: {}, ok: true } },
    ]);
    expect(
      s
        .readFacts()
        .some(
          (f) =>
            f.kind === "step-taken" &&
            f.case_id === "c-000001" &&
            f.payload.includes('"step":"reopen"'),
        ),
    ).toBe(true);

    s.runSubHost("tick");
    expect(builder()?.prompts, "returning identical debt nudges seat again").toHaveLength(2);
    expect(builder()?.prompts.at(-1)).toContain("c-000001");
    expect(builder()?.prompts.at(-1)).toContain("`empty`");

    s.runSubHost("tick");
    expect(builder()?.prompts, "returned debt is nudged once").toHaveLength(2);
  },
);
