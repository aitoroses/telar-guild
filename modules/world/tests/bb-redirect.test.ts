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

// The redirect across polls: each poll applies the holder the previous one returned, the way the
// host does, while bb keeps listing what it listed before.

const THREAD = "thr_redirect_2";
const AT = "2026-12-07T10:00:00.000Z";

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
    title: "telar acme s-000011",
    status: "active",
    parentThreadId: null,
    archivedAt: null,
    deletedAt: null,
    createdAt: 1796035096770,
    updatedAt: 1796042070939,
    runtime: { displayStatus: "active" },
  },
});

const question = (id: string) => ({
  id,
  threadId: THREAD,
  status: "pending",
  payload: {
    kind: "user_question",
    questions: [
      { id: "question_0", prompt: "Which way?", multiSelect: false, options: [] },
      { id: "question_0_custom", prompt: "Other", multiSelect: false, options: [] },
    ],
  },
});

type Holder = Readonly<Record<string, string>>;

const builder = (holder: Holder): FakeReadSeat => ({
  id: "s-000011",
  role: "builder",
  phase: "active",
  binding: { kind: "case", case: "c-000011" },
  eligibleFor: [],
  labels: {},
  holder: { runner: "bb", thread: THREAD, ...holder },
});

function poll(holder: Holder, listed: readonly object[], answerExit = 0) {
  const answered: string[] = [];
  const report: RunnerReport = bbRunner.poll(
    { ref: THREAD, options: {} },
    {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({ seats: [builder(holder)] }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req: WorldProcessRequest) {
        const [group, sub, verb, id] = req.args ?? [];
        if (group === "thread" && sub === "show") return result(0, showJson);
        if (sub === "interactions" && verb === "list") return result(0, JSON.stringify(listed));
        if (sub === "interactions" && verb === "answer") {
          answered.push(id ?? "");
          return result(answerExit, "{}");
        }
        return result(0, "{}");
      },
    },
  );
  const next: Record<string, string> = { ...holder };
  for (const [k, v] of Object.entries(report.holder ?? {})) if (typeof v === "string") next[k] = v;
  return { report, answered, next };
}

describe("the bb runner redirects each question once across polls", () => {
  it("answers two questions bb keeps listing once each, then makes no call", () => {
    const listed = [question("pint_a"), question("pint_b")];
    const first = poll({}, listed);
    const second = poll(first.next, listed);
    const third = poll(second.next, listed);
    expect([...first.answered, ...second.answered, ...third.answered]).toEqual([
      "pint_a",
      "pint_b",
    ]);
    expect(third.next["redirectedQuestions"]).toBe("2");
    expect(third.next["pendingInteraction"] ?? "(none)").toBe("(none)");
  });

  it("drops a redirected id from the holder once bb no longer lists it", () => {
    const first = poll({}, [question("pint_a")]);
    expect(first.next["redirectedInteractions"]).toBe("pint_a");
    const gone = poll(first.next, [question("pint_c")]);
    expect(gone.answered).toEqual(["pint_c"]);
    expect(gone.next["redirectedInteractions"]).toBe("pint_c");
  });

  it("leaves the holder unchanged when bb refuses the answer", () => {
    const refused = poll({}, [question("pint_a")], 1);
    expect(refused.answered).toEqual(["pint_a"]);
    expect(refused.report.holder ?? {}).toEqual(poll({}, []).report.holder ?? {});
    expect(refused.report.holder?.["pendingInteraction"]).toBeUndefined();
    expect(refused.report.holder?.["redirectedInteractions"]).toBeUndefined();
  });
});
