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

// Proof for the order "no dialogs: the runner redirects every provider question to Ask, and the
// dialog-to-consult relay is removed" (c-000481), written from the order before any build. It
// drives the bb runner's poll with a fake bb whose interactions follow bb's JSON: a question
// dialog lists each base question and, beside it, a free-text `<id>_custom` question. It asserts
// only what bb and the host observe: the bb commands the poll runs, the answers it reports and
// the holder it writes.

const THREAD = "thr_redirect_1";
const AT = "2026-12-07T10:00:00.000Z";
const BUILDER_TEXT =
  "No dialogs here. Decide by the default answer rule and record it in decisions. If the rule does not settle it, answer Ask with telar answer (telar show gives the shape).";
const TEXT_START = "No dialogs here. Decide by the default answer rule and record it in decisions.";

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
    title: "telar acme s-000010",
    status: "active",
    parentThreadId: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: 1796035096770,
    updatedAt: 1796042070939,
    runtime: { displayStatus: "active" },
  },
});

const base = (id: string) => ({
  id,
  threadId: THREAD,
  status: "pending",
  statusReason: null,
  createdAt: 1796042070000,
  expiresAt: null,
  resolvedAt: null,
  turnId: "turn_1",
  providerId: "acp-claude",
  providerThreadId: "pt_1",
  providerRequestId: `req_${id}`,
  resolution: null,
});

const userQuestion = (id: string) => ({
  ...base(id),
  payload: {
    kind: "user_question",
    questions: [
      {
        id: "question_0",
        prompt: "Where are the reopen findings?",
        multiSelect: false,
        allowFreeText: false,
        required: true,
        options: [
          { value: "show", label: "In telar show", description: "Read .cases" },
          { value: "query", label: "In a query", description: "Run telar query" },
        ],
      },
      {
        id: "question_0_custom",
        prompt: "Other",
        multiSelect: false,
        allowFreeText: true,
        required: false,
        options: [],
      },
    ],
  },
});

const approval = (id: string) => ({
  ...base(id),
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
});

type Holder = Readonly<Record<string, string>>;

const seat = (role: string, binding: FakeReadSeat["binding"], holder: Holder): FakeReadSeat => ({
  id: "s-000010",
  role,
  phase: "active",
  binding,
  eligibleFor: [],
  labels: {},
  holder: { runner: "bb", thread: THREAD, ...holder },
});

const builderSeat = (holder: Holder = {}) =>
  seat("builder", { kind: "case", case: "c-000010" }, holder);
const chiefSeat = (holder: Holder = {}) => seat("chief-of-staff", { kind: "all" }, holder);
const leadSeat = (holder: Holder = {}) =>
  seat("lead", { kind: "field", field: "project", value: "acme" }, holder);

const RESOLVING_VERBS = new Set(["answer", "approve", "grant", "deny", "respond"]);

function poll(
  s: FakeReadSeat,
  interactions: readonly { readonly id: string }[],
  answerExit = 0,
): { readonly report: RunnerReport; readonly calls: readonly WorldProcessRequest[] } {
  const calls: WorldProcessRequest[] = [];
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
        const [group, sub, verb] = req.args ?? [];
        if (group === "thread" && sub === "show") return result(0, showJson);
        if (group === "thread" && sub === "interactions" && verb === "list")
          return result(0, JSON.stringify(interactions));
        if (group === "thread" && sub === "interactions" && verb === "answer")
          return result(answerExit, answerExit === 0 ? '{"ok":true}' : '{"ok":false}');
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

/** The `--text` values of one call, as `<questionId>=<text>`. */
const texts = (call: WorldProcessRequest | undefined): readonly string[] => {
  const args = call?.args ?? [];
  return args.flatMap((a, i) => (args[i - 1] === "--text" ? [a] : []));
};
const choices = (call: WorldProcessRequest | undefined): readonly string[] => {
  const args = call?.args ?? [];
  return args.flatMap((a, i) => (args[i - 1] === "--choice" ? [a] : []));
};

/** The seat's holder after a poll: what it had, with the report's fields written over it. */
const nextHolder = (before: FakeReadSeat, report: RunnerReport): Holder =>
  Object.fromEntries(
    Object.entries({ ...before.holder, ...report.holder }).flatMap(([k, v]) =>
      typeof v === "string" ? [[k, v]] : [],
    ),
  );

const cleared = (v: string | undefined) => v === undefined || v === "" || v === "(none)";

describe("c-000481 proof: the runner redirects every provider question to Ask", () => {
  it("answers a builder's pending question once, on its _custom id, with the fixed text", () => {
    const { report, calls } = poll(builderSeat(), [userQuestion("pint_b1")]);
    const resolving = resolvingCalls(calls);
    expect(resolving).toHaveLength(1);
    const [call] = resolving;
    expect(call?.args?.slice(0, 3)).toEqual(["thread", "interactions", "answer"]);
    expect(call?.args).toContain("pint_b1");
    expect(call?.args).toContain(THREAD);
    expect(texts(call)).toEqual([`question_0_custom=${BUILDER_TEXT}`]);
    expect(choices(call)).toEqual([]);
    expect(report.answers ?? []).toEqual([]);
    expect(report.holder?.["redirectedQuestions"]).toBe("1");
  });

  it("makes no second answer call on the next poll of the same pending question", () => {
    const first = builderSeat();
    const once = poll(first, [userQuestion("pint_b1")]);
    const again = poll(builderSeat(nextHolder(first, once.report)), [userQuestion("pint_b1")]);
    expect(resolvingCalls(again.calls)).toEqual([]);
    expect(again.report.answers ?? []).toEqual([]);
    expect(nextHolder(builderSeat(nextHolder(first, once.report)), again.report)).toMatchObject({
      redirectedQuestions: "1",
    });
  });

  it("adds one to the holder's count for each newly redirected question", () => {
    const { report, calls } = poll(builderSeat({ redirectedQuestions: "4" }), [
      userQuestion("pint_b2"),
    ]);
    expect(resolvingCalls(calls)).toHaveLength(1);
    expect(report.holder?.["redirectedQuestions"]).toBe("5");
  });

  it("answers a chief of staff's question once, pointing at the conversation's ask instead", () => {
    const { report, calls } = poll(chiefSeat(), [userQuestion("pint_c1")]);
    const resolving = resolvingCalls(calls);
    expect(resolving).toHaveLength(1);
    const [only] = texts(resolving[0]);
    expect(texts(resolving[0])).toHaveLength(1);
    expect(only?.startsWith(`question_0_custom=${TEXT_START}`)).toBe(true);
    expect(only).not.toBe(`question_0_custom=${BUILDER_TEXT}`);
    expect(only).toMatch(/conversation/i);
    expect(choices(resolving[0])).toEqual([]);
    expect(report.answers ?? []).toEqual([]);
    expect(report.holder?.["redirectedQuestions"]).toBe("1");
  });

  it("redirects a question on every role, here a lead's, with the fixed text", () => {
    const { report, calls } = poll(leadSeat(), [userQuestion("pint_l1")]);
    const resolving = resolvingCalls(calls);
    expect(resolving).toHaveLength(1);
    expect(texts(resolving[0])).toEqual([`question_0_custom=${BUILDER_TEXT}`]);
    expect(report.holder?.["redirectedQuestions"]).toBe("1");
  });

  it("leaves a permission interaction untouched and shows it as pendingInteraction", () => {
    const { report, calls } = poll(builderSeat(), [approval("pint_p1")]);
    expect(resolvingCalls(calls)).toEqual([]);
    expect(report.answers ?? []).toEqual([]);
    expect(cleared(report.holder?.["pendingInteraction"])).toBe(false);
    expect(cleared(report.holder?.["redirectedQuestions"])).toBe(true);
  });

  it("calls again on the next poll when bb refused the answer", () => {
    const first = builderSeat();
    const failed = poll(first, [userQuestion("pint_b3")], 1);
    expect(resolvingCalls(failed.calls)).toHaveLength(1);
    expect(cleared(failed.report.holder?.["redirectedQuestions"])).toBe(true);
    const retried = poll(builderSeat(nextHolder(first, failed.report)), [userQuestion("pint_b3")]);
    expect(resolvingCalls(retried.calls)).toHaveLength(1);
    expect(retried.report.holder?.["redirectedQuestions"]).toBe("1");
  });
});
