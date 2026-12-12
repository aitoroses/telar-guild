import { expect, expectTypeOf, it } from "vitest";
import type { work as source } from "../installation/entry.ts";
import { work } from "../installation/installation.mjs";

const target = "group:example/project#7";
const reason = "Unblocks the release";

it("builds the chief's Prioritize answers for a spec and a single outcome", () => {
  expect(work.prioritize({ target, position: "first", reason })).toStrictEqual({
    _tag: "Prioritize",
    target,
    position: "first",
    reason,
  });
  const move = {
    target: "case:c-000002",
    position: "before",
    before: target,
    expiresAtMs: 2000,
    reason,
  } as const;
  expect(work.prioritize(move)).toStrictEqual({ ...move, _tag: "Prioritize" });
  expect(work.clearPriority({ target: move.target, reason })).toStrictEqual({
    _tag: "Prioritize",
    target: move.target,
    position: "clear",
    reason,
  });
});

it("requires a qualified target, a reason and a reference for relative moves", () => {
  expectTypeOf<typeof work>().toEqualTypeOf<typeof source>();
  type Move = Parameters<typeof work.prioritize>[0];
  type Clear = Parameters<typeof work.clearPriority>[0];
  expectTypeOf<{ target: "group:7"; position: "first"; reason: string }>().not.toExtend<Move>();
  expectTypeOf<{
    target: typeof target;
    position: "before";
    reason: string;
  }>().not.toExtend<Move>();
  expectTypeOf<{
    target: typeof target;
    reason: string;
    expiresAtMs: number;
  }>().not.toExtend<Clear>();
  expectTypeOf<{ target: typeof target }>().not.toExtend<Clear>();
});
