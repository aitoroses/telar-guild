import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { optionId } from "../../messages/index.ts";
import { defineQuery, withTrail } from "../../queries/index.ts";
import {
  guildInstallation,
  namespacedId,
  validateAgainstPublishedSchema,
  type TelarSpecV1,
} from "../../protocols/index.ts";
import {
  GENERATED_SCENARIO_PACKS,
  invokeTelar,
  resolvePinnedTelarBin,
  runScenarioWithTrail,
  scenario,
  scenarioId,
  stepIdOf,
  storyId,
  storyScenario,
  telarRunArgs,
  type ScenarioStepV1,
} from "../index.ts";

const VALID_BRIEF = {
  headline: "Drop legacy v1 endpoint before launch",
  context: "Two integration suites still target v1 while v2 is green across all repos.",
  ask: "Approve dropping v1 now or keep a 30-day shim?",
  options: [
    {
      id: optionId("drop-v1"),
      label: "Drop v1 now",
      consequence: "Removes shim maintenance immediately.",
    },
  ],
  recommendation: { optionId: optionId("drop-v1"), reason: "Zero live traffic on v1." },
  evidence: [{ kind: "pr", id: "42", title: "Migrate integration tests to v2" }],
  urgency: "normal",
} as const;

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const CheckOutputSchema = Schema.Struct({
  ok: Schema.Boolean,
  fields: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      code: Schema.NonEmptyString,
      message: Schema.NonEmptyString,
      fix: Schema.NonEmptyString,
    }),
  ),
});

const DraftFileSchema = Schema.Struct({
  format: Schema.Literal("telar.draft/1"),
  debt: Schema.Struct({
    case: Schema.NonEmptyString,
    seat: Schema.NonEmptyString,
    role: Schema.NonEmptyString,
    shape: Schema.NonEmptyString,
    variants: Schema.Array(Schema.NonEmptyString),
  }),
  instructions: Schema.Struct({
    shape: Schema.NonEmptyString,
    tag: Schema.optionalKey(Schema.NonEmptyString),
    variants: Schema.Array(Schema.NonEmptyString),
    fields: Schema.Array(
      Schema.Struct({
        path: Schema.String,
        kind: Schema.NonEmptyString,
        required: Schema.Boolean,
        variant: Schema.optionalKey(Schema.NonEmptyString),
        description: Schema.optionalKey(Schema.NonEmptyString),
        examples: Schema.Array(Schema.Unknown),
        limits: Schema.Struct({
          nonEmpty: Schema.optionalKey(Schema.Boolean),
          maxLength: Schema.optionalKey(Schema.Int),
        }),
        audience: Schema.optionalKey(Schema.Literals(["person", "agent"])),
      }),
    ),
  }),
  answer: Schema.Record(Schema.String, Schema.Unknown),
});

const CountFacts = defineQuery({
  name: "count-facts",
  version: 1,
  sql: "SELECT COUNT(*) AS count FROM facts",
  row: Schema.Struct({ count: Schema.Int }),
});

const AllFacts = defineQuery({
  name: "all-facts-ordered",
  version: 1,
  sql: "SELECT seq, id, batch_id, at_ms, case_id, spec_version, source, ref, method, kind, payload FROM facts ORDER BY seq ASC",
  row: Schema.Struct({
    seq: Schema.Int,
    id: Schema.NonEmptyString,
    batch_id: Schema.NonEmptyString,
    at_ms: Schema.Int,
    case_id: Schema.NullOr(Schema.NonEmptyString),
    spec_version: Schema.NonEmptyString,
    source: Schema.NonEmptyString,
    ref: Schema.NullOr(Schema.String),
    method: Schema.NonEmptyString,
    kind: Schema.NonEmptyString,
    payload: Schema.NonEmptyString,
  }),
});

const CaseAndSeat = defineQuery({
  name: "first-case-and-seat",
  version: 1,
  sql: "SELECT kind, payload FROM facts WHERE kind IN ('case-opened', 'seat-bound') ORDER BY seq ASC",
  row: Schema.Struct({ kind: Schema.NonEmptyString, payload: Schema.NonEmptyString }),
});

function readIds(trailPath: string): { readonly caseId: string; readonly cosSeatId: string } {
  return withTrail(trailPath, (trail) => {
    const rows = CountFacts.run(trail);
    expect(rows[0]?.count).toBeGreaterThan(0);
    let caseId = "";
    let cosSeatId = "";
    for (const row of CaseAndSeat.run(trail)) {
      const parsed: unknown = JSON.parse(row.payload);
      if (typeof parsed !== "object" || parsed === null) continue;
      if (row.kind === "case-opened" && caseId === "") {
        const id: unknown = Reflect.get(parsed, "case_id");
        if (typeof id === "string") caseId = id;
      } else if (row.kind === "seat-bound") {
        const role: unknown = Reflect.get(parsed, "role");
        const id: unknown = Reflect.get(parsed, "seat_id");
        if (role === "chief-of-staff" && typeof id === "string") cosSeatId = id;
      }
    }
    expect(caseId.length).toBeGreaterThan(0);
    expect(cosSeatId.length).toBeGreaterThan(0);
    return { caseId, cosSeatId };
  });
}

function factCount(trailPath: string): number {
  return withTrail(trailPath, (trail) => CountFacts.run(trail)[0]?.count ?? -1);
}

describe("pinned telar draft, check, answer, and replay on guild trails (Stories 40-41)", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("drafts instructions, reports only failing fields on check, rehearses refusals without mutating SQLite, answers, and replays", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-t6-draft-"));
    try {
      const setupScenario = storyScenario({
        id: scenarioId("guild/t6-draft-setup"),
        title: "Open conversation with chief-of-staff debt and away user for draft/check/answer",
        stories: [storyId("story-40"), storyId("story-41")],
        origin: { kind: "compiled-from-config", config: testConfig() },
      })
        .world({ clockStart: "2026-01-01T00:00:00Z" })
        .open("$c1", {
          protocol: "conversation",
          data: {
            kind: "subject",
            title: "Draft workflow",
            doneWhen: "Draft checked and submitted",
            area: "core",
            notes: [],
          },
        })
        .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
        .bindSeat("$user", { binding: "all", role: "user" })
        .roleAvailability({ role: "user", available: false, reason: "offline" })
        .build();

      const scenarioPath = path.join(dir, "setup.scenario.json");
      const trailPath = path.join(dir, "trail.sqlite");
      const { runArgs, pluginArgs } = telarRunArgs(setupScenario, dir);
      writeFileSync(scenarioPath, JSON.stringify(setupScenario));
      const run = invokeTelar(
        bin,
        ["scenario", "run", "--trail", trailPath, ...runArgs, scenarioPath],
        {
          cwd: REPO_ROOT,
        },
      );
      expect(run.exitCode, run.stderr).toBe(0);

      const { caseId, cosSeatId } = readIds(trailPath);
      const countBefore = factCount(trailPath);
      const draftPath = path.join(dir, "ask.draft.json");

      const draft = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          caseId,
          "--seat",
          cosSeatId,
          "--variant",
          "AskNonReserved",
          "--out",
          draftPath,
          ...pluginArgs,
        ],
        { cwd: REPO_ROOT },
      );
      expect(draft.exitCode, draft.stderr).toBe(0);

      const rawDraft: unknown = JSON.parse(readFileSync(draftPath, "utf8"));
      validateAgainstPublishedSchema("telar.draft.v1.schema.json", rawDraft, {
        repoRoot: REPO_ROOT,
      });
      const decodedDraft = Schema.decodeUnknownSync(DraftFileSchema)(rawDraft);
      const headlineInst = decodedDraft.instructions.fields.find(
        (f) => f.path === "/brief/headline",
      );
      expect(headlineInst).toMatchObject({
        path: "/brief/headline",
        kind: "string",
        required: true,
        description: "What happened, in one line",
        audience: "person",
        limits: { nonEmpty: true, maxLength: 80 },
      });

      const overlongDraft = {
        ...decodedDraft,
        answer: {
          _tag: "AskNonReserved",
          brief: { ...VALID_BRIEF, headline: "x".repeat(81) },
          operation: { _tag: "AcceptScope", project: "demo-app", scopeId: "v2" },
        },
      };
      writeFileSync(draftPath, JSON.stringify(overlongDraft, null, 2));

      const badCheck = invokeTelar(bin, ["check", "--trail", trailPath, ...runArgs, draftPath], {
        cwd: REPO_ROOT,
      });
      expect(badCheck.exitCode).not.toBe(0);
      const problems = Schema.decodeUnknownSync(CheckOutputSchema)(JSON.parse(badCheck.stdout));
      expect(problems.ok).toBe(false);
      expect(problems.fields).toHaveLength(1);
      expect(problems.fields[0]).toMatchObject({
        path: "/brief/headline",
        code: "too-long",
      });
      expect(factCount(trailPath)).toBe(countBefore);

      const spendDraftPath = path.join(dir, "spend.draft.json");
      const spendDraft = {
        ...decodedDraft,
        answer: {
          _tag: "DecideSpend",
          operation: { _tag: "ApproveSpend", budgetRef: "infra-q4", maxUsd: 500 },
          outcome: "approve",
          rationale: "attempt reserved class as chief of staff",
        },
      };
      writeFileSync(spendDraftPath, JSON.stringify(spendDraft, null, 2));
      const rehearsed = invokeTelar(
        bin,
        ["check", "--trail", trailPath, ...runArgs, spendDraftPath],
        {
          cwd: REPO_ROOT,
        },
      );
      expect(rehearsed.exitCode).not.toBe(0);
      expect(rehearsed.stderr).toContain("UNAUTHORIZED_CLASS");
      expect(factCount(trailPath)).toBe(countBefore);

      const validDraft = {
        ...decodedDraft,
        answer: {
          _tag: "AskNonReserved",
          brief: VALID_BRIEF,
          operation: { _tag: "AcceptScope", project: "demo-app", scopeId: "v2" },
        },
      };
      writeFileSync(draftPath, JSON.stringify(validDraft, null, 2));
      const okCheck = invokeTelar(bin, ["check", "--trail", trailPath, ...runArgs, draftPath], {
        cwd: REPO_ROOT,
      });
      expect(okCheck.exitCode, okCheck.stderr).toBe(0);
      expect(Schema.decodeUnknownSync(CheckOutputSchema)(JSON.parse(okCheck.stdout))).toEqual({
        ok: true,
        fields: [],
      });
      expect(factCount(trailPath)).toBe(countBefore);

      const submitted = invokeTelar(bin, ["answer", "--trail", trailPath, ...runArgs, draftPath], {
        cwd: REPO_ROOT,
      });
      expect(submitted.exitCode, submitted.stderr).toBe(0);
      expect(submitted.stdout).toContain("ANSWER_RECORDED");
      expect(factCount(trailPath)).toBeGreaterThan(countBefore);

      const replay = invokeTelar(bin, ["scenario", "replay", trailPath], { cwd: REPO_ROOT });
      expect(replay.exitCode, replay.stderr).toBe(0);
      expect(replay.stdout).toContain("REPLAY_OK");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses telar check without --plugin when the trail's pinned spec declares hooks.send", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-t6-check-plugin-"));
    try {
      const baseSpec = guildInstallation(testConfig()).spec;
      const hookSpec: TelarSpecV1 = {
        ...baseSpec,
        hooks: { send: namespacedId("guild.send") },
      };
      const allowAllScript = [
        `printf '%s\\n' '{"type":"declare","v":1,"name":"allow","fills":["hook:guild.send"]}';`,
        `while IFS= read -r line; do id=$(printf '%s' "$line" | sed -n 's/.*"id":"\\([^"]*\\)".*/\\1/p');`,
        `printf '{"type":"answer","id":"%s","value":{"allow":true}}\\n' "$id"; done`,
      ].join(" ");
      const pluginArgs = [
        "--plugin",
        "guild",
        "--exec",
        "/bin/sh",
        "--arg",
        "-c",
        "--arg",
        allowAllScript,
      ];

      const sc = scenario({
        id: scenarioId("t6/check-requires-plugin"),
        title: "Open conversation under hooks.send spec",
        spec: hookSpec,
      })
        .open("$c1", {
          protocol: "conversation",
          data: {
            kind: "subject",
            title: "Plugin check",
            doneWhen: "Done",
            area: "core",
            notes: [],
          },
        })
        .bindSeat("$cos", { binding: "case", role: "chief-of-staff", case: "$c1" })
        .build();

      const scenarioPath = path.join(dir, "hook.scenario.json");
      const trailPath = path.join(dir, "trail.sqlite");
      const draftPath = path.join(dir, "draft.json");
      writeFileSync(scenarioPath, JSON.stringify(sc));

      const run = invokeTelar(
        bin,
        ["scenario", "run", "--trail", trailPath, ...pluginArgs, "--", scenarioPath],
        { cwd: REPO_ROOT },
      );
      expect(run.exitCode, run.stderr).toBe(0);

      const { caseId, cosSeatId } = readIds(trailPath);
      const draft = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          caseId,
          "--seat",
          cosSeatId,
          "--variant",
          "CloseRequest",
          "--out",
          draftPath,
          ...pluginArgs,
        ],
        { cwd: REPO_ROOT },
      );
      expect(draft.exitCode, draft.stderr).toBe(0);

      const checkNoPlugin = invokeTelar(bin, ["check", "--trail", trailPath, draftPath], {
        cwd: REPO_ROOT,
      });
      expect(checkNoPlugin.exitCode).not.toBe(0);
      expect(checkNoPlugin.stderr).toContain("PLUGIN_REQUIRED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses telar draft with DEBT_NOT_OPEN for All/Scope seats on blind cases while case-bound seats draft and answer (Story 14)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-story14-blind-draft-"));
    try {
      const design = {
        summary: "Small change",
        removes: "Old handler",
        plan: [{ title: "Replace handler", estLines: 120 }],
        estimatedLines: 120,
        changesShape: true,
      };
      const setupScenario = storyScenario({
        id: scenarioId("guild/story-14-blind-draft-setup"),
        title: "Open blind reading and proof cases with All, Scope, and Case seats",
        stories: [storyId("story-14")],
        origin: { kind: "compiled-from-config", config: testConfig() },
      })
        .world({ clockStart: "2026-01-01T00:00:00Z" })
        .open("$o1", {
          protocol: "outcome",
          scope: "demo-app",
          data: {
            project: "demo-app",
            title: "Blind proof CLI check",
            doneWhen: "Checks green",
            subtraction: "Remove old handler",
          },
        })
        .open("$o2", {
          protocol: "outcome",
          scope: "demo-app",
          data: {
            project: "demo-app",
            title: "Blind reading CLI check",
            doneWhen: "Checks green",
            subtraction: "Remove old route",
          },
        })
        .bindSeat("$lead", { binding: "scope", role: "lead", scope: "demo-app" })
        .bindSeat("$b1", { binding: "case", role: "builder", case: "$o1" })
        .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
        .bindSeat("$arch_all", { binding: "all", role: "architect" })
        .bindSeat("$ver_scope", { binding: "scope", role: "verifier", scope: "demo-app" })
        .answer(
          { case: "$o1", seat: "$b1", payload: design },
          {
            bind: {
              $dr1: {
                kind: "case",
                protocol: "reading",
                parent: "$o1",
                forRole: "architect",
                index: -1,
              },
            },
          },
        )
        .bindSeat("$arch_dr1", { binding: "case", role: "architect", case: "$dr1" })
        .answer({ case: "$dr1", seat: "$arch_dr1", payload: { _tag: "Ready", findings: [] } })
        .answer(
          { case: "$o1", seat: "$lead", payload: { _tag: "Go" } },
          {
            bind: { $proof: { kind: "case", protocol: "proof", parent: "$o1", index: -1 } },
            expect: { states: { $o1: "building", $proof: "writing" } },
          },
        )
        .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$proof" })
        .answer(
          { case: "$o2", seat: "$b2", payload: design },
          {
            bind: {
              $dr2: {
                kind: "case",
                protocol: "reading",
                parent: "$o2",
                forRole: "architect",
                index: -1,
              },
            },
            expect: { states: { $o2: "design-review" } },
          },
        )
        .bindSeat("$arch_dr2", { binding: "case", role: "architect", case: "$dr2" })
        .build();

      const scenarioPath = path.join(dir, "setup.scenario.json");
      const trailPath = path.join(dir, "trail.sqlite");
      const { runArgs, pluginArgs } = telarRunArgs(setupScenario, dir);
      writeFileSync(scenarioPath, JSON.stringify(setupScenario));
      const run = invokeTelar(
        bin,
        ["scenario", "run", "--trail", trailPath, ...runArgs, scenarioPath],
        { cwd: REPO_ROOT },
      );
      expect(run.exitCode, run.stderr).toBe(0);

      const ids = withTrail(trailPath, (trail) => {
        let readingCaseId = "";
        let proofCaseId = "";
        let archAllSeatId = "";
        let archCaseSeatId = "";
        let verScopeSeatId = "";
        let verCaseSeatId = "";
        for (const row of CaseAndSeat.run(trail)) {
          const parsed: unknown = JSON.parse(row.payload);
          if (typeof parsed !== "object" || parsed === null) continue;
          if (row.kind === "case-opened") {
            const proto: unknown = Reflect.get(parsed, "protocol");
            const id: unknown = Reflect.get(parsed, "case_id");
            if (typeof id !== "string") continue;
            if (proto === "reading") readingCaseId = id;
            if (proto === "proof") proofCaseId = id;
          } else if (row.kind === "seat-bound") {
            const role: unknown = Reflect.get(parsed, "role");
            const id: unknown = Reflect.get(parsed, "seat_id");
            const binding: unknown = Reflect.get(parsed, "binding");
            if (typeof id !== "string" || typeof binding !== "object" || binding === null) continue;
            const kind: unknown = Reflect.get(binding, "kind");
            if (role === "architect" && kind === "all") archAllSeatId = id;
            if (role === "architect" && kind === "case") archCaseSeatId = id;
            if (role === "verifier" && kind === "scope") verScopeSeatId = id;
            if (role === "verifier" && kind === "case") verCaseSeatId = id;
          }
        }
        return {
          readingCaseId,
          proofCaseId,
          archAllSeatId,
          archCaseSeatId,
          verScopeSeatId,
          verCaseSeatId,
        };
      });
      expect(ids.readingCaseId.length).toBeGreaterThan(0);
      expect(ids.proofCaseId.length).toBeGreaterThan(0);
      expect(ids.archAllSeatId.length).toBeGreaterThan(0);
      expect(ids.archCaseSeatId.length).toBeGreaterThan(0);
      expect(ids.verScopeSeatId.length).toBeGreaterThan(0);
      expect(ids.verCaseSeatId.length).toBeGreaterThan(0);

      const countBefore = factCount(trailPath);
      const allDraft = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          ids.readingCaseId,
          "--seat",
          ids.archAllSeatId,
          "--variant",
          "Ready",
          "--out",
          path.join(dir, "all.draft.json"),
          ...pluginArgs,
        ],
        { cwd: REPO_ROOT },
      );
      expect(allDraft.exitCode).not.toBe(0);
      expect(allDraft.stderr).toContain("DEBT_NOT_OPEN");
      expect(allDraft.stderr).not.toContain("SEAT_NOT_ELIGIBLE");

      const scopeDraft = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          ids.proofCaseId,
          "--seat",
          ids.verScopeSeatId,
          "--out",
          path.join(dir, "scope.draft.json"),
          ...pluginArgs,
        ],
        { cwd: REPO_ROOT },
      );
      expect(scopeDraft.exitCode).not.toBe(0);
      expect(scopeDraft.stderr).toContain("DEBT_NOT_OPEN");
      expect(scopeDraft.stderr).not.toContain("SEAT_NOT_ELIGIBLE");

      const proofDraftPath = path.join(dir, "proof.draft.json");
      const proofDraft = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          ids.proofCaseId,
          "--seat",
          ids.verCaseSeatId,
          "--out",
          proofDraftPath,
          ...pluginArgs,
        ],
        { cwd: REPO_ROOT },
      );
      expect(proofDraft.exitCode, proofDraft.stderr).toBe(0);

      const caseDraftPath = path.join(dir, "case.draft.json");
      const caseDraft = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          ids.readingCaseId,
          "--seat",
          ids.archCaseSeatId,
          "--variant",
          "Ready",
          "--out",
          caseDraftPath,
          ...pluginArgs,
        ],
        { cwd: REPO_ROOT },
      );
      expect(caseDraft.exitCode, caseDraft.stderr).toBe(0);

      const decodedDraft = Schema.decodeUnknownSync(DraftFileSchema)(
        JSON.parse(readFileSync(caseDraftPath, "utf8")),
      );
      const forgedAllDraftPath = path.join(dir, "forged-all.draft.json");
      writeFileSync(
        forgedAllDraftPath,
        JSON.stringify(
          {
            ...decodedDraft,
            debt: { ...decodedDraft.debt, seat: ids.archAllSeatId },
            answer: { _tag: "Ready", findings: [] },
          },
          null,
          2,
        ),
      );
      const forgedAnswer = invokeTelar(
        bin,
        ["answer", "--trail", trailPath, ...runArgs, forgedAllDraftPath],
        { cwd: REPO_ROOT },
      );
      expect(forgedAnswer.exitCode).not.toBe(0);
      expect(forgedAnswer.stderr).toContain("DEBT_NOT_OPEN");
      expect(factCount(trailPath)).toBe(countBefore);

      writeFileSync(
        caseDraftPath,
        JSON.stringify({ ...decodedDraft, answer: { _tag: "Ready", findings: [] } }, null, 2),
      );
      const answered = invokeTelar(
        bin,
        ["answer", "--trail", trailPath, ...runArgs, caseDraftPath],
        { cwd: REPO_ROOT },
      );
      expect(answered.exitCode, answered.stderr).toBe(0);
      expect(answered.stdout).toContain("ANSWER_RECORDED");
      expect(factCount(trailPath)).toBeGreaterThan(countBefore);

      const replay = invokeTelar(bin, ["scenario", "replay", trailPath], { cwd: REPO_ROOT });
      expect(replay.exitCode, replay.stderr).toBe(0);
      expect(replay.stdout).toContain("REPLAY_OK");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("Story 14: every direct SEAT_NOT_ELIGIBLE refusal on proof and reading cases leaves persisted SQLite facts unchanged", () => {
    const pack = GENERATED_SCENARIO_PACKS.find((p) => p.name === "outcome-close");
    const entry = pack
      ?.build()
      .find((item) => item.scenario.id === scenarioId("guild/story-14-blind-readings"));
    expect(entry).toBeDefined();
    if (entry === undefined) return;

    const base = entry.scenario;
    const expectedRefusalIds = [
      "refuse-proof-answer-scope",
      "refuse-proof-send-scope",
      "refuse-reading-arch-answer",
      "refuse-reading-ver-answer",
      "refuse-reading-arch-send",
      "refuse-reading-ver-send",
    ] as const;

    const refusalIndices = base.steps.flatMap((step, index) => {
      const result = step.expect?.["result"];
      return typeof result === "object" &&
        result !== null &&
        Reflect.get(result, "code") === "SEAT_NOT_ELIGIBLE"
        ? [index]
        : [];
    });
    expect(refusalIndices.map((i) => stepIdOf(base.steps[i] ?? { input: {} }))).toEqual([
      ...expectedRefusalIds,
    ]);

    const refusalSet = new Set(refusalIndices);
    const strippedSteps: ScenarioStepV1[] = base.steps.filter((_, i) => !refusalSet.has(i));
    const [firstStripped, ...restStripped] = strippedSteps;
    expect(firstStripped).toBeDefined();
    if (firstStripped === undefined) return;

    const fullFacts = runScenarioWithTrail(
      base,
      (trail) => {
        for (const proof of entry.queryProofs ?? []) proof.assert(trail);
        return AllFacts.run(trail);
      },
      { bin, repoRoot: REPO_ROOT },
    );
    const strippedFacts = runScenarioWithTrail(
      { ...base, steps: [firstStripped, ...restStripped] },
      (trail) => AllFacts.run(trail),
      { bin, repoRoot: REPO_ROOT },
    );
    expect(fullFacts).toEqual(strippedFacts);
  });
});
