import { describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type RunnerReport,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { bbRunner } from "../index.ts";

// Proof for the order "a case-bound seat's provider dialog becomes a consult, answered back into
// the dialog" (c-000268), written from its doneWhen, invariants and outOfScope before any build.
// It drives the bb runner's poll with a fake bb whose interactions follow bb's own JSON (an
// interaction is {id, threadId, status, payload, resolution, ...}; a question's options carry
// value, label and description). It asserts only what the host and bb observe: the answers the
// poll reports, the holder it writes and the bb commands it runs.

const THREAD = "thr_consult_1";
const CASE = "c-000010";
const AT = "2026-12-06T10:00:00.000Z";

const result = (exitCode: number, stdout: string): WorldProcessResult => ({
  exitCode,
  stdout,
  stderr: "",
  startedAt: AT,
  endedAt: AT,
});

const showJson = JSON.stringify({
  thread: {
    id: THREAD,
    projectId: "proj_1",
    environmentId: "env_1",
    providerId: "acp-claude",
    title: "telar acme s-000010 · builder",
    status: "active",
    parentThreadId: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: 1796035096770,
    updatedAt: 1796042070939,
    runtime: { displayStatus: "active" },
  },
});

const base = (id: string, status: string) => ({
  id,
  threadId: THREAD,
  status,
  statusReason: null,
  createdAt: 1796042070000,
  expiresAt: null,
  resolvedAt: status === "pending" ? null : 1796042080000,
  turnId: "turn_1",
  providerId: "acp-claude",
  providerThreadId: "pt_1",
  providerRequestId: `req_${id}`,
});

const userQuestion = (id: string, status = "pending") => ({
  ...base(id, status),
  payload: {
    kind: "user_question",
    questions: [
      {
        id: "q1",
        prompt: "Speed up the slow guide script, or raise its test timeout?",
        multiSelect: false,
        allowFreeText: true,
        required: true,
        options: [
          { value: "speed-up", label: "Speed up the script", description: "Shorten the test" },
          { value: "raise", label: "Raise the timeout", description: "Give it a longer limit" },
        ],
      },
    ],
  },
  resolution:
    status === "pending"
      ? null
      : { kind: "user_answer", answers: { q1: { selected: ["speed-up"] } } },
});

const approval = (id: string) => ({
  ...base(id, "pending"),
  payload: {
    kind: "approval",
    subject: {
      kind: "command",
      itemId: "item_1",
      command: "rm -rf build",
      cwd: null,
      actions: [],
      sessionGrant: null,
    },
    reason: null,
    availableDecisions: ["allow_once", "deny"],
  },
  resolution: null,
});

const seat = (
  o: { role: string; binding: FakeReadSeat["binding"] },
  holder: Readonly<Record<string, string>>,
): FakeReadSeat => ({
  id: "s-000010",
  role: o.role,
  phase: "active",
  binding: o.binding,
  eligibleFor: [],
  labels: {},
  holder: { runner: "bb", thread: THREAD, ...holder },
});

const builderSeat = (holder: Readonly<Record<string, string>> = {}) =>
  seat({ role: "builder", binding: { kind: "case", case: CASE } }, holder);
const leadSeat = (holder: Readonly<Record<string, string>> = {}) =>
  seat({ role: "lead", binding: { kind: "field", field: "project", value: "acme" } }, holder);

const RESOLVING_VERBS = new Set(["answer", "approve", "grant", "deny", "respond"]);

function poll(
  s: FakeReadSeat,
  interactions: readonly { readonly id: string }[],
): { readonly report: RunnerReport; readonly calls: readonly WorldProcessRequest[] } {
  const calls: WorldProcessRequest[] = [];
  const byId = new Map(interactions.map((i) => [i.id, i] as const));
  const report = bbRunner.poll(
    { ref: THREAD, options: {} },
    {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({ seats: [s] }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        calls.push(req);
        const [group, sub, verb, id] = req.args ?? [];
        if (group === "thread" && sub === "show") return result(0, showJson);
        if (group === "thread" && sub === "interactions" && verb === "list")
          return result(0, JSON.stringify(interactions));
        if (group === "thread" && sub === "interactions" && verb === "show") {
          const found = id === undefined ? undefined : byId.get(id);
          return found === undefined
            ? result(1, JSON.stringify({ ok: false, error: { code: "not_found" } }))
            : result(0, JSON.stringify(found));
        }
        return result(0, "{}");
      },
    },
  );
  return { report, calls };
}

const resolvingCalls = (calls: readonly WorldProcessRequest[]) =>
  calls.filter(
    (c) =>
      c.args?.[0] === "thread" &&
      c.args[1] === "interactions" &&
      RESOLVING_VERBS.has(c.args[2] ?? ""),
  );

const cleared = (v: string | undefined) => v === undefined || v === "" || v === "(none)";

describe("c-000268 proof: a case-bound seat's dialog is relayed as a consult", () => {
  it("relays a pending user_question on a builder seat as one Ask on its case and records it", () => {
    const { report, calls } = poll(builderSeat(), [userQuestion("pint_q1")]);
    expect(report.answers).toHaveLength(1);
    expect(report.answers?.[0]).toMatchObject({
      case: CASE,
      payload: {
        _tag: "Ask",
        interaction: "pint_q1",
        questions: [
          {
            id: "q1",
            prompt: "Speed up the slow guide script, or raise its test timeout?",
            multiSelect: false,
            options: [{ label: "Speed up the script" }, { label: "Raise the timeout" }],
          },
        ],
      },
    });
    expect(report.holder?.["relayedInteraction"]).toBe("pint_q1");
    expect(resolvingCalls(calls)).toEqual([]);
  });

  it("does not relay the same question twice while its consult is unanswered", () => {
    const { report, calls } = poll(builderSeat({ relayedInteraction: "pint_q1" }), [
      userQuestion("pint_q1"),
    ]);
    expect(report.answers ?? []).toEqual([]);
    expect(resolvingCalls(calls)).toEqual([]);
  });

  it("relays Withdraw on the seat's case when the question was answered in bb first", () => {
    const { report, calls } = poll(builderSeat({ relayedInteraction: "pint_q1" }), [
      userQuestion("pint_q1", "resolved"),
    ]);
    expect(report.answers).toHaveLength(1);
    expect(report.answers?.[0]).toMatchObject({
      case: CASE,
      payload: { _tag: "Withdraw", interaction: "pint_q1" },
    });
    expect(cleared(report.holder?.["relayedInteraction"])).toBe(true);
    expect(resolvingCalls(calls)).toEqual([]);
  });

  it("never resolves an approval: it marks it pending and relays nothing", () => {
    const { report, calls } = poll(builderSeat(), [approval("pint_a1")]);
    expect(report.answers ?? []).toEqual([]);
    expect(cleared(report.holder?.["pendingInteraction"])).toBe(false);
    expect(cleared(report.holder?.["relayedInteraction"])).toBe(true);
    expect(resolvingCalls(calls)).toEqual([]);
  });

  it("does not relay a project-bound seat's question: it marks it pending", () => {
    const { report, calls } = poll(leadSeat(), [userQuestion("pint_l1")]);
    expect(report.answers ?? []).toEqual([]);
    expect(report.holder?.["pendingInteraction"]).toBe("user_question");
    expect(resolvingCalls(calls)).toEqual([]);
  });

  it("after a refused relay, skips that question and marks it pending instead of asking again", () => {
    const { report, calls } = poll(
      builderSeat({ relayedInteraction: "pint_q1", relayRefused: "UNSATISFIED_NEED" }),
      [userQuestion("pint_q1")],
    );
    expect(report.answers ?? []).toEqual([]);
    expect(report.holder?.["skippedInteraction"]).toBe("pint_q1");
    expect(report.holder?.["pendingInteraction"]).toBe("user_question");
    expect(resolvingCalls(calls)).toEqual([]);
  });
});
