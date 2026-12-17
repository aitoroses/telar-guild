import { expect, it } from "vitest";
import { GUILD_ROLE_NAMES } from "../modules/primitives/index.ts";
import { assess, choices, decisions } from "./lib/role-decisions.ts";

it("catches unsupported actions, invented evidence and omissions for every operating role", () => {
  for (const role of GUILD_ROLE_NAMES) {
    if (role === "user") continue;
    for (const example of decisions[role]) {
      const [, accepted, evidence] = example;
      const decision = { action: accepted[0] ?? "", facts: [evidence], reason: "Observed" };
      expect(assess(example, decision)).toEqual([]);
      for (const action of choices) {
        expect(assess(example, { ...decision, action }).includes("action")).toBe(
          !accepted.includes(action),
        );
      }
      expect(assess(example, { ...decision, facts: ["F999", "the"], reason: "" })).toEqual([
        "missing evidence",
        "unknown evidence",
        "missing reason",
      ]);
    }
  }
});
