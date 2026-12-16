import * as Schema from "effect/Schema";
import { expect, it } from "vitest";
import { DeliveryPolicySchema } from "../index.ts";

const base = { maxElapsedMinutes: 90, maxCostUsd: 5, maxReopenRounds: 2 };
const rule = { when: { orderKind: "OrderPart" }, budget: base };
const valid = Schema.is(DeliveryPolicySchema);
it("accepts a base without history and rejects ambiguous rules", () => {
  expect(valid({ base, mode: "observe" })).toBe(true);
  expect(valid({ base, mode: "enforce", rules: [rule] })).toBe(true);
  expect(valid({ base, mode: "observe", rules: [rule, rule] })).toBe(false);
  expect(valid({ base, mode: "observe", rules: [{ ...rule, when: { orderKind: "title" } }] })).toBe(
    false,
  );
  for (const key of Object.keys(base))
    expect(valid({ base: { ...base, [key]: 0 }, mode: "observe" })).toBe(false);
});
