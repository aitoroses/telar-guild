import { describe, expect, it } from "vitest";
import { call as installationCall } from "../../../installation/installation.mjs";
import * as B from "../../protocols/index.ts";

const record = { question: "q", questionVersion: "v", inputHash: "h", seat: "s-1", cost: 0 };
const CONTINUE = { kind: "continue" };
const settle = (outcome: string) => ({ kind: "settle", outcome });
const vote = (rung: number, option: string, probability: number) => ({
  ...record,
  rung,
  option,
  probability,
});
const scored = (rung: number, score: number) => ({ ...record, rung, score });
const seat = (label: string) => ({ role: B.architect, label, threshold: 0.5 });
const answer = (holds: boolean) => ({ type: "answer", id: "c-1", value: { holds } });

function call(point: string, args: unknown): unknown {
  return installationCall({ type: "call", id: "c-1", point, args });
}
const majority = (answers: readonly unknown[], rung: number, want: unknown) =>
  call("evaluator:guild/evaluator/majority/1", {
    answers,
    params: { quorum: 2, thresholds: [0.5, 0.5, 0.5] },
    rung,
    rungCount: 4,
    expect: want,
  });
const score = (answers: readonly unknown[], rung: number, want: unknown) =>
  call("evaluator:guild/evaluator/score/1", {
    answers,
    params: { spread: 2 },
    rung,
    rungCount: 3,
    expect: want,
  });

describe("majorityPolicy()", () => {
  const user = { role: B.user, label: "user" } as const;
  const seats = [seat("first"), seat("second"), seat("third")] as const;

  it("admits only a quorum from floor(n/2)+1 to n", () => {
    expect(() => B.majorityPolicy(seats, user, 1)).toThrow("must be an integer from 2 to 3");
    expect(() => B.majorityPolicy(seats, user, 4)).toThrow("must be an integer from 2 to 3");
    expect(B.majorityPolicy(seats, user, 2).policy).toMatchObject({
      evaluator: "guild/evaluator/majority/1",
      params: { quorum: 2 },
    });
  });
});

describe("guild plugin check fills", () => {
  it("guild/evaluator/majority/1 settles once two confident seats agree, and continues before", () => {
    const one = [vote(0, "ready", 0.9)];
    const two = [...one, vote(1, "ready", 0.7)];
    const unsure = [...one, vote(1, "ready", 0.3)];
    expect(majority(one, 0, CONTINUE)).toEqual(answer(true));
    expect(majority(two, 1, settle("ready"))).toEqual(answer(true));
    expect(majority(two, 1, CONTINUE)).toEqual(answer(false));
    expect(majority(unsure, 1, CONTINUE)).toEqual(answer(true));
    const last = [...unsure, vote(3, "not-ready", 0.1)];
    expect(majority(last, 3, settle("not-ready"))).toEqual(answer(true));
  });

  it("guild/evaluator/score/1 agrees within the spread, never with one answer, and decides at the last rung", () => {
    expect(score([scored(0, 2)], 0, CONTINUE)).toEqual(answer(true));
    expect(score([scored(0, 2), scored(1, 9)], 1, CONTINUE)).toEqual(answer(true));
    expect(score([scored(0, 4), scored(1, 5)], 1, settle("agreed"))).toEqual(answer(true));
    const all = [scored(0, 2), scored(1, 9), scored(2, 5)];
    expect(score(all, 2, settle("decided"))).toEqual(answer(true));
  });

  it("refuses arguments that do not decode, with an error frame", () => {
    expect(call("evaluator:guild/evaluator/score/1", { answers: [], rung: 0 })).toMatchObject({
      type: "error",
      id: "c-1",
      code: "INVALID_INPUT",
    });
  });
});
