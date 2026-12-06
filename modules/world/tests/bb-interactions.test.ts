import { describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type RunnerReport,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { bbRunner } from "../index.ts";

// The relay's answer path (ADR 0088): an answered consult goes back into the dialog through
// `bb thread interactions answer`, retried until bb takes it, and only when every chosen label
// maps onto one option of the dialog.

const THREAD = "thr_relay_1";
const CASE = "c-000020";
const AT = "2026-12-06T10:00:00.000Z";
const LONG = "x".repeat(200);

const result = (exitCode: number, stdout: string): WorldProcessResult => ({
  exitCode,
  stdout,
  stderr: "",
  startedAt: AT,
  endedAt: AT,
});

const showJson = JSON.stringify({
  thread: { id: THREAD, status: "active", runtime: { displayStatus: "active" } },
});

const question = (id: string, labels: readonly string[]) => ({
  id,
  threadId: THREAD,
  status: "pending",
  payload: {
    kind: "user_question",
    questions: [
      {
        id: "q1",
        prompt: "Which way?",
        multiSelect: false,
        options: labels.map((label, i) => ({ value: `v${String(i)}`, label, description: label })),
      },
    ],
  },
  resolution: null,
});

const builder = (holder: Readonly<Record<string, string>>) => ({
  id: "s-000020",
  role: "builder",
  phase: "active" as const,
  binding: { kind: "case" as const, case: CASE },
  eligibleFor: [],
  labels: {},
  holder: { runner: "bb", thread: THREAD, ...holder },
});

function poll(o: {
  readonly holder: Readonly<Record<string, string>>;
  readonly labels: readonly string[];
  readonly choice?: readonly string[];
  readonly answerExit?: number;
}): { readonly report: RunnerReport; readonly answerCalls: readonly WorldProcessRequest[] } {
  const calls: WorldProcessRequest[] = [];
  const rows =
    o.choice === undefined
      ? {}
      : {
          "consult-answer": [
            { case: "c-000021", answers: JSON.stringify([{ questionId: "q1", choice: o.choice }]) },
          ],
        };
  const report = bbRunner.poll(
    { ref: THREAD, options: {} },
    {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({ seats: [builder(o.holder)], rows }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        calls.push(req);
        const [group, sub, verb] = req.args ?? [];
        if (group === "thread" && sub === "show") return result(0, showJson);
        if (group === "thread" && sub === "interactions" && verb === "list")
          return result(0, JSON.stringify([question("pint_r1", o.labels)]));
        if (group === "thread" && sub === "interactions" && verb === "answer")
          return result(o.answerExit ?? 0, "{}");
        return result(0, "{}");
      },
    },
  );
  const answerCalls = calls.filter((c) => c.args?.[1] === "interactions" && c.args[2] === "answer");
  return { report, answerCalls };
}

const cleared = (v: string | undefined) => v === undefined || v === "" || v === "(none)";
const choices = (call: WorldProcessRequest | undefined) =>
  (call?.args ?? []).filter((_, i, a) => a[i - 1] === "--choice");

describe("the relay answers a consult back into its dialog", () => {
  it("keeps the relay when bb refuses the answer, and retries it without a second Ask", () => {
    const relayed = { relayedInteraction: "pint_r1" };
    const failed = poll({
      holder: relayed,
      labels: ["Speed up"],
      choice: ["Speed up"],
      answerExit: 1,
    });
    expect(failed.answerCalls).toHaveLength(1);
    expect(failed.report.holder?.["relayedInteraction"]).toBeUndefined();
    expect(failed.report.answers ?? []).toEqual([]);

    const retried = poll({ holder: relayed, labels: ["Speed up"], choice: ["Speed up"] });
    expect(choices(retried.answerCalls[0])).toEqual(["q1=v0"]);
    expect(cleared(retried.report.holder?.["relayedInteraction"])).toBe(true);
    expect(retried.report.answers ?? []).toEqual([]);
  });

  it("maps a label clipped to 200 characters back to its option", () => {
    const labels = [`${LONG}a`, "Short"];
    const asked = poll({ holder: {}, labels });
    const shown = asked.report.answers?.[0]?.payload as {
      readonly questions: readonly { readonly options: readonly { readonly label: string }[] }[];
    };
    const label = shown.questions[0]?.options[0]?.label ?? "";
    expect(label).toHaveLength(200);

    const answered = poll({ holder: { relayedInteraction: "pint_r1" }, labels, choice: [label] });
    expect(choices(answered.answerCalls[0])).toEqual(["q1=v0"]);
  });

  it("gives labels that clip to the same text distinct choices", () => {
    const labels = [`${LONG}a`, `${LONG}b`];
    const asked = poll({ holder: {}, labels });
    const shown = asked.report.answers?.[0]?.payload as {
      readonly questions: readonly { readonly options: readonly { readonly label: string }[] }[];
    };
    const [first, second] = shown.questions[0]?.options.map((o) => o.label) ?? [];
    expect(first).not.toBe(second);

    const answered = poll({
      holder: { relayedInteraction: "pint_r1" },
      labels,
      choice: [second ?? ""],
    });
    expect(choices(answered.answerCalls[0])).toEqual(["q1=v1"]);
  });

  it("refuses a choice that maps to no option: no answer, the dialog is skipped and shown", () => {
    const { report, answerCalls } = poll({
      holder: { relayedInteraction: "pint_r1" },
      labels: ["Speed up"],
      choice: ["Raise the timeout"],
    });
    expect(answerCalls).toEqual([]);
    expect(report.holder?.["skippedInteraction"]).toBe("pint_r1");
    expect(cleared(report.holder?.["relayedInteraction"])).toBe(true);
    expect(report.holder?.["pendingInteraction"]).toBe("user_question");
  });
});
