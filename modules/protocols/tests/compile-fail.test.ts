import * as Schema from "effect/Schema";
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
