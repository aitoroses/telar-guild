import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { caseRef } from "../../messages/index.ts";
import * as B from "../index.ts";

const opt = <O extends string>(id: O) => ({ id, description: B.oneLine(`Choose ${id}`) });
const base = {
  id: B.questionId("ship-it"),
  text: B.questionText("Should this change ship?"),
  input: Schema.NonEmptyString,
  options: [opt("yes"), opt("no")],
  requiresEvidence: false,
} as const;

describe("defineQuestion", () => {
  it("refuses a duplicate option id and an option that is not an identifier", () => {
    expect(() => B.defineQuestion({ ...base, options: [opt("yes"), opt("yes")] })).toThrow(
      "duplicate option yes",
    );
    expect(() => B.defineQuestion({ ...base, options: [opt("yes"), opt("No way")] })).toThrow(
      "is not an identifier",
    );
  });

  it("versions the question by its content, so changing text or input changes the version", () => {
    const v = B.defineQuestion(base).version;
    expect(B.defineQuestion(base).version).toBe(v);
    expect(B.defineQuestion({ ...base, text: B.questionText("Ship it now?") }).version).not.toBe(v);
    expect(
      B.defineQuestion({ ...base, input: Schema.Struct({ head: Schema.NonEmptyString }) }).version,
    ).not.toBe(v);
    expect(v).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("judgmentAnswerSchema", () => {
  const answer = { option: "yes", probability: 0.9, cost: 0.02, rationale: "Tests pass" };
  const evidence = [caseRef("c-000001", "Green build")];

  it("admits only the question's options and a probability between 0 and 1", () => {
    const decode = Schema.decodeUnknownSync(B.judgmentAnswerSchema(B.defineQuestion(base)));
    expect(decode(answer)).toEqual(answer);
    expect(() => decode({ ...answer, option: "maybe" })).toThrow();
    expect(() => decode({ ...answer, probability: 1.2 })).toThrow();
    expect(() => decode({ ...answer, cost: -1 })).toThrow();
  });

  it("requires non-empty evidence exactly when the question requires evidence", () => {
    const optional = Schema.decodeUnknownSync(B.judgmentAnswerSchema(B.defineQuestion(base)));
    const required = Schema.decodeUnknownSync(
      B.judgmentAnswerSchema(B.defineQuestion({ ...base, requiresEvidence: true })),
    );
    expect(optional(answer)).toEqual(answer);
    expect(() => required(answer)).toThrow();
    expect(() => required({ ...answer, evidence: [] })).toThrow();
    expect(required({ ...answer, evidence })).toEqual({ ...answer, evidence });
  });
});

describe("ladder", () => {
  const cheap = { role: "reviewer", label: B.rungLabel("cheap"), threshold: 0.9 } as const;
  const user = { role: "user", label: B.rungLabel("user") } as const;

  it("refuses a threshold outside 0..1 and two rungs of one role with one label", () => {
    expect(() => B.ladder([{ ...cheap, threshold: 1.2 }], user)).toThrow("not a probability");
    expect(() => B.ladder([cheap, { ...cheap, threshold: 0.8 }], user)).toThrow(
      "share the label cheap",
    );
    expect(B.ladder([cheap], user)).toMatchObject({ _tag: "Ladder", rungs: [cheap], last: user });
  });
});

const rung = (role: string, label: string) =>
  ({ role, label: B.rungLabel(label), threshold: 0.8 }) as const;
const user = { role: "user", label: B.rungLabel("user") } as const;
const q = B.defineQuestion(base);
const overrideSeats = (j: B.JudgmentProtocol, k: number) =>
  (j.protocols["ship-it-override"]?.steps ?? [])
    .filter((s) => s.from === `overriding-${k}`)
    .flatMap((s) =>
      s.needs.flatMap((n) => (n.kind === "answer" ? (n.seatLabel?.values ?? []) : [])),
    )
    .toSorted();

describe("judgmentProtocol's override", () => {
  it("comes from the judgment's own policy, so only the seats above a rung may override it", () => {
    expect(Object.hasOwn(B, "overrideProtocol")).toBe(false);
    const policy = B.ladder(
      [rung("reviewer", "cheap"), rung("architect", "mid"), rung("architect", "strong")],
      user,
    );
    const j = B.judgmentProtocol(q, policy);
    expect(overrideSeats(j, 0)).toEqual(["mid", "strong", "user"]);
    expect(overrideSeats(j, 1)).toEqual(["strong", "user"]);
    expect(overrideSeats(j, 2)).toEqual(["user"]);
    expect(j.protocols["ship-it-override"]?.predecessorProtocol).toBe("ship-it");
  });

  it("is absent for a one-rung policy, which has no higher rung", () => {
    expect(B.judgmentProtocol(q, B.ladder([], user)).protocols["ship-it-override"]).toBeUndefined();
  });
});
