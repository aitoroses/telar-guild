import * as Schema from "effect/Schema";
import { BriefSchema, type StdBrief } from "../../messages/index.ts";
import { describe, expect, it } from "vitest";
import * as B from "../index.ts";

describe("judgment brands", () => {
  it("only defineQuestion builds a Question, so its version is always the definition's hash", () => {
    const def = {
      id: B.questionId("ship-it"),
      text: B.questionText("Should this change ship?"),
      input: Schema.NonEmptyString,
      options: [
        { id: "yes", description: B.oneLine("Ship it") },
        { id: "no", description: B.oneLine("Hold it") },
      ],
      requiresEvidence: false,
    } as const;
    const version = B.defineQuestion(def).version;
    // @ts-expect-error an object literal lacks the unexported Question brand
    const forged: B.Question<"yes" | "no", string> = { ...def, version };
    expect(forged.version).toBe(version);
  });
});

describe("question inputs keep their types", () => {
  const options = [
    { id: "clear", description: B.oneLine("The brief can be acted on") },
    { id: "unclear", description: B.oneLine("The brief needs another pass") },
  ] as const;

  it("takes BriefSchema as a question input", () => {
    const clarity: B.Question<"clear" | "unclear", StdBrief> = B.defineQuestion({
      id: B.questionId("clarity"),
      text: B.questionText("Can the reader act on this brief?"),
      input: BriefSchema,
      options,
      requiresEvidence: false,
    });
    expect(clarity.version).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keeps a branded input's brand, so judgmentOpenData refuses an unbranded value", () => {
    const Head = Schema.NonEmptyString.pipe(Schema.brand("Head"));
    const q = B.defineQuestion({
      id: B.questionId("result-size"),
      text: B.questionText("How large is this result?"),
      input: Schema.Struct({ head: Head }),
      options,
      requiresEvidence: false,
    });
    const head = Schema.decodeUnknownSync(Head)("4f2a9c1");
    expect(B.judgmentOpenData(q, { head }).input).toEqual({ head: "4f2a9c1" });
    // @ts-expect-error a plain string is not a Head
    expect(B.judgmentOpenData(q, { head: "4f2a9c1" }).input).toEqual({ head: "4f2a9c1" });
  });
});

describe("policy brands", () => {
  it("only ladder builds a Ladder, so its thresholds and seats were checked", () => {
    const user = { role: "user", label: B.rungLabel("user") } as const;
    const cheap = { role: "reviewer", label: B.rungLabel("cheap"), threshold: 0.9 } as const;
    expect(B.policySeats(B.ladder([cheap], user))).toEqual([cheap, user]);
    // @ts-expect-error an object literal lacks the unexported Ladder brand
    const forged: B.Policy = { _tag: "Ladder", rungs: [cheap, cheap], last: user };
    expect(B.policySeats(forged)).toHaveLength(3);
  });
});
