import { describe, expect, it } from "vitest";
import type { UpcastFact, UpcastInput } from "telar/spec";
import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
} from "../../config/index.ts";
import { UNMAPPED_LEGACY_REPO } from "../../primitives/index.ts";
import {
  GUILD_UPCASTERS,
  consultUpcaster,
  conversationUpcaster,
  createOutcomeUpcaster,
  delegationUpcaster,
  escalationUpcaster,
  outcomeRepoResolutionFromConfig,
  outcomeUpcaster,
  readingUpcaster,
} from "../index.ts";

// Facts shaped like the two cases the live trail kept pinned: c-000502, an outcome whose last
// builder result was AlreadyMet, and c-000126, a conversation with one old decision row.

const input = (
  protocol: string,
  data: Record<string, unknown>,
  facts: UpcastFact[],
): UpcastInput => ({
  case: "c-000502",
  protocol,
  state: "merge-requested",
  from: "old",
  to: "new",
  data,
  facts,
});

const answer = (id: string, batch: string, role: string, payload: unknown): UpcastFact => ({
  id,
  batch,
  kind: "answer-recorded",
  payload: { case_id: "c-000502", seat_id: "s-000009", role, shape: "x", payload },
});

const appendDecision = (id: string, batch: string, value: unknown): UpcastFact => ({
  id,
  batch,
  kind: "case-data-recorded",
  payload: { case_id: "c-000126", field: "decisions", mode: "append", value },
});

const openedWithParent = (parent: string): UpcastFact => ({
  id: "f-000001",
  batch: "b-000001",
  kind: "case-opened",
  payload: { case_id: "c-000502", protocol: "reading", parent },
});

describe("guild/upcaster/outcome/1", () => {
  const data = { project: "telar-guild", head: "abc", round: "f-018000" };

  it("derives resultKind from the last builder result and strips retired await fields", () => {
    const facts = [
      answer("f-017900", "b-1", "builder", { _tag: "Built", head: "old" }),
      answer("f-018000", "b-2", "lead", { _tag: "Reopen" }),
      answer("f-018116", "b-3", "builder", { _tag: "AlreadyMet", head: "abc" }),
      answer("f-018200", "b-4", "lead", { _tag: "Merge" }),
    ];
    expect(
      outcomeUpcaster.upcast(
        input("outcome", { ...data, awaits: [], awaitFrom: "building", awaitReason: "old" }, facts),
      ).data,
    ).toEqual({
      ...data,
      resultKind: "already-met",
      sizeAttempt: "",
      releaseAttempt: "",
    });
  });

  it("reads built when the last result is Built or no result exists", () => {
    const built = [
      answer("f-1", "b-1", "builder", { _tag: "AlreadyMet" }),
      answer("f-2", "b-2", "builder", { _tag: "Built" }),
    ];
    expect(outcomeUpcaster.upcast(input("outcome", data, built)).data["resultKind"]).toBe("built");
    expect(outcomeUpcaster.upcast(input("outcome", data, [])).data["resultKind"]).toBe("built");
  });

  it("leaves resultKind and attempt values alone when present while backfilling missing attempt fields and stripping retired await fields", () => {
    const current = { ...data, awaits: ["c-1"], awaitFrom: "shaped", resultKind: "built" };
    const facts = [answer("f-1", "b-1", "builder", { _tag: "AlreadyMet" })];
    expect(outcomeUpcaster.upcast(input("outcome", current, facts)).data).toEqual({
      ...data,
      resultKind: "built",
      sizeAttempt: "",
      releaseAttempt: "",
    });
    const withAttempts = {
      ...data,
      resultKind: "built",
      sizeAttempt: "f-000010",
      releaseAttempt: "f-000020",
    };
    expect(outcomeUpcaster.upcast(input("outcome", withAttempts, facts)).data).toEqual(
      withAttempts,
    );
  });

  it("maps legacy owner/name repo to installation repos[].id, leaves valid ids untouched, and clears unmapped values idempotently", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");
    const cfg = testConfig({
      projects: [
        {
          id: projectId("web"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Web passes",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("api"),
              remote: "git@github.com:acme/api.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
        {
          id: projectId("ops"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Ops passes",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("ops-api"),
              remote: "https://github.com/acme/api.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("worker"),
              remote: "https://github.com/acme/worker.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    const resolution = outcomeRepoResolutionFromConfig(cfg);
    const upcaster = createOutcomeUpcaster(() => resolution);
    const baseOutcome = {
      project: "web",
      head: "abc123",
      round: "f-018000",
      resultKind: "built",
      sizeAttempt: "",
      releaseAttempt: "",
    };

    // Valid repo id stays untouched
    expect(upcaster.upcast(input("outcome", { ...baseOutcome, repo: "api" }, [])).data).toEqual({
      ...baseOutcome,
      repo: "api",
    });

    // Unique owner/name (case-insensitive, with or without .git) maps to repos[].id
    const mappedWorker = upcaster.upcast(
      input("outcome", { ...baseOutcome, repo: "Acme/Worker.git" }, []),
    ).data;
    expect(mappedWorker).toEqual({ ...baseOutcome, repo: "worker" });
    expect(upcaster.upcast(input("outcome", mappedWorker, [])).data).toEqual(mappedWorker);

    // Ambiguous owner/name across two projects is disambiguated by outcome project
    expect(
      upcaster.upcast(input("outcome", { ...baseOutcome, project: "web", repo: "acme/api" }, []))
        .data["repo"],
    ).toBe("api");
    expect(
      upcaster.upcast(input("outcome", { ...baseOutcome, project: "ops", repo: "acme/api" }, []))
        .data["repo"],
    ).toBe("ops-api");
    // Ambiguous owner/name without matching project marks repo as unmapped instead of guessing
    expect(
      upcaster.upcast(input("outcome", { ...baseOutcome, project: "other", repo: "acme/api" }, []))
        .data,
    ).toEqual({ ...baseOutcome, project: "other", repo: UNMAPPED_LEGACY_REPO });

    // Unknown / unmapped repo is marked with UNMAPPED_LEGACY_REPO idempotently without mutating input
    const legacyUnknown = { ...baseOutcome, repo: "other/unknown" };
    const marked = upcaster.upcast(input("outcome", legacyUnknown, [])).data;
    expect(marked).toEqual({ ...baseOutcome, repo: UNMAPPED_LEGACY_REPO });
    expect(legacyUnknown.repo).toBe("other/unknown");
    expect(upcaster.upcast(input("outcome", marked, [])).data).toEqual(marked);
  });
});

describe("guild/upcaster/conversation/1", () => {
  const operation = { _tag: "ApproveSpend", amount: 10 };
  const oldRow = { operation, outcome: "approve", rationale: "Within budget", class: "money" };
  const typedRow = {
    fact: "f-000900",
    role: "chief-of-staff",
    decisions: [{ decision: "Keep it", why: "Because", evidence: [] }],
  };

  it("maps an old row to the answer in its batch, keeping who decided and which answer", () => {
    const facts = [
      answer("f-011379", "b-004467", "user", { _tag: "ResolveDecision", outcome: "approve" }),
      appendDecision("f-011382", "b-004467", {
        class: "money",
        rationale: "Within budget",
        outcome: "approve",
        operation,
      }),
      answer("f-011500", "b-004500", "chief-of-staff", { _tag: "Note" }),
    ];
    const data = { title: "Spend", decisions: [oldRow, typedRow] };
    expect(conversationUpcaster.upcast(input("conversation", data, facts)).data).toEqual({
      title: "Spend",
      decisions: [
        {
          fact: "f-011379",
          role: "user",
          decisions: [{ decision: "approve ApproveSpend", why: "Within budget", evidence: [] }],
          operation,
          outcome: "approve",
          class: "money",
        },
        typedRow,
      ],
    });
  });

  it("refuses an old row with no matching decisions append", () => {
    const facts = [
      answer("f-011379", "b-004467", "user", { _tag: "ResolveDecision" }),
      appendDecision("f-011382", "b-004467", { ...oldRow, rationale: "Something else" }),
    ];
    const data = { decisions: [oldRow] };
    expect(() => conversationUpcaster.upcast(input("conversation", data, facts))).toThrow(
      expect.objectContaining({ name: "UpcasterError", code: "UNMAPPED_DECISION" }),
    );
  });

  it("refuses an old row whose append batch records no answer", () => {
    const facts = [appendDecision("f-011382", "b-004467", oldRow)];
    expect(() =>
      conversationUpcaster.upcast(input("conversation", { decisions: [oldRow] }, facts)),
    ).toThrow(expect.objectContaining({ code: "UNMAPPED_DECISION" }));
  });
});

describe("guild/upcaster/escalation/1", () => {
  const operation = { _tag: "SetPriority", project: "beta", level: "high" };
  const oldRow = {
    operation,
    outcome: "approve",
    rationale: "Reliability first",
    class: "decide-as-user",
  };
  const baseData = {
    area: "telar",
    project: "beta",
    kind: "subject",
    title: "Need user call",
    doneWhen: "Decided",
    notes: ["Opened"],
    decisions: [],
  };

  it("strips retired awaits, awaitReason, and orderedProject while keeping every other key unchanged", () => {
    const legacy = {
      ...baseData,
      awaits: ["c-000010"],
      awaitReason: "Waiting",
      orderedProject: "beta",
    };
    expect(escalationUpcaster.upcast(input("escalation", legacy, [])).data).toEqual(baseData);
    expect(
      escalationUpcaster.upcast(input("escalation", { ...baseData, orderedProject: "beta" }, []))
        .data,
    ).toEqual(baseData);
    expect(escalationUpcaster.upcast(input("escalation", baseData, [])).data).toEqual(baseData);
  });

  it("maps legacy untyped decision rows and strips awaits together", () => {
    const facts = [
      answer("f-000101", "b-000050", "user", { _tag: "DecideNonReserved", outcome: "approve" }),
      appendDecision("f-000102", "b-000050", oldRow),
    ];
    const data = { ...baseData, awaits: [], decisions: [oldRow] };
    expect(escalationUpcaster.upcast(input("escalation", data, facts)).data).toEqual({
      ...baseData,
      decisions: [
        {
          fact: "f-000101",
          role: "user",
          decisions: [{ decision: "approve SetPriority", why: "Reliability first", evidence: [] }],
          operation,
          outcome: "approve",
          class: "decide-as-user",
        },
      ],
    });
  });

  it("refuses an old decision row with no matching append", () => {
    const data = { ...baseData, decisions: [oldRow] };
    expect(() => escalationUpcaster.upcast(input("escalation", data, []))).toThrow(
      expect.objectContaining({ name: "UpcasterError", code: "UNMAPPED_DECISION" }),
    );
  });
});

describe("guild/upcaster/consult/1", () => {
  const baseData = {
    project: "beta",
    asker: "builder",
    owner: "architect",
    ask: "f-000050",
    questions: [{ id: "q1", prompt: "Which?", options: [], multiSelect: false }],
    answers: [],
    decisions: [],
  };

  it("strips retired awaits and awaitReason while keeping every other key unchanged", () => {
    const legacy = { ...baseData, awaits: ["c-000099"], awaitReason: "Waiting" };
    expect(consultUpcaster.upcast(input("consult", legacy, [])).data).toEqual(baseData);
    expect(consultUpcaster.upcast(input("consult", baseData, [])).data).toEqual(baseData);
  });
});

describe("guild/upcaster/reading/1", () => {
  const baseData = {
    project: "beta",
    reader: "reviewer",
    round: "f-000010",
    head: "abc123",
    changeKind: "same-shape",
    resultKind: "built",
    docsPaths: [],
    findings: [],
    priorFindings: [],
    proofScenarios: [],
    proofChecks: [],
    proofFindings: [],
    unresolvedVerdicts: [],
    consultAsk: "none",
  };

  it("strips retired awaits and awaitReason and backfills outcome from case-opened.parent and outcomeTitle from project", () => {
    const legacy = { ...baseData, awaits: ["c-000042"], awaitReason: "Waiting" };
    const facts = [openedWithParent("c-000499")];
    const once = readingUpcaster.upcast(input("reading", legacy, facts)).data;
    expect(once).toEqual({
      ...baseData,
      outcome: "c-000499",
      outcomeTitle: "beta",
    });
    expect(readingUpcaster.upcast(input("reading", once, facts)).data).toEqual(once);
  });

  it("falls back to project then 'outcome' when case-opened parent or project is absent, and preserves existing values", () => {
    expect(readingUpcaster.upcast(input("reading", baseData, [])).data).toEqual({
      ...baseData,
      outcome: "beta",
      outcomeTitle: "beta",
    });
    const { project: _p, ...withoutProject } = baseData;
    expect(readingUpcaster.upcast(input("reading", withoutProject, [])).data).toEqual({
      ...withoutProject,
      outcome: "outcome",
      outcomeTitle: "outcome",
    });
    const current = { ...baseData, outcome: "c-000777", outcomeTitle: "Keep existing title" };
    expect(
      readingUpcaster.upcast(input("reading", current, [openedWithParent("c-000499")])).data,
    ).toEqual(current);
  });
});

describe("guild/upcaster/delegation/1", () => {
  const baseData = {
    targetInstance: "telar",
    targetCase: "c-000012",
    title: "Ship release",
    summary: "Track remote case",
  };

  it("strips retired awaits and awaitReason while keeping every other key unchanged", () => {
    const legacy = { ...baseData, awaits: ["c-000043"], awaitReason: "Waiting" };
    expect(delegationUpcaster.upcast(input("delegation", legacy, [])).data).toEqual(baseData);
    expect(delegationUpcaster.upcast(input("delegation", baseData, [])).data).toEqual(baseData);
  });
});

describe("GUILD_UPCASTERS", () => {
  it("lists all six guild upcasters", () => {
    expect(GUILD_UPCASTERS.map((u) => u.id)).toEqual([
      outcomeUpcaster.id,
      conversationUpcaster.id,
      escalationUpcaster.id,
      consultUpcaster.id,
      readingUpcaster.id,
      delegationUpcaster.id,
    ]);
  });
});
