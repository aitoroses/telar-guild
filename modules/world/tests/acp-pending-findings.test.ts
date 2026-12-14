import { afterEach, describe, expect, it } from "vitest";
import { RuntimeError, type WorldPowers } from "telar/spec";
import { CARGO_TARGET_RULE } from "../../primitives/index.ts";
import {
  activeSeat,
  builder,
  createWorld,
  outcome,
  removeWorlds,
  rulesFor,
  startTurn,
} from "./seat-world.ts";

afterEach(removeWorlds);

const PREFACE =
  "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.";
const debts = [{ case: "c-000010", role: "builder", shape: "outcome-build-result" }];
const finding = {
  case: "c-000010",
  field: "priorFindings",
  title: "Retry is unbounded",
  detail: "Cap the checkout retry at three attempts.",
};

const world = (rows: readonly unknown[]) => {
  const w = createWorld();
  return w.powers({
    cases: [outcome],
    seats: [activeSeat(builder.seat)],
    rules: rulesFor(w.remote),
    rows: { "pending-findings": rows },
  });
};

describe("guild/runtime/acp/1 lists a seat's pending findings in a new session's first prompt", () => {
  it("appends the findings block after the worktree preface on a new session", () => {
    expect(startTurn(world([finding]), builder, { session: "new", debts }).promptPrefix).toBe(
      `${PREFACE}\n\nPending findings on your debts:\n- c-000010 priorFindings: Retry is unbounded — Cap the checkout retry at three attempts.\n\n${CARGO_TARGET_RULE}`,
    );
  });

  it("adds no block on a stored session, or when no finding is pending", () => {
    expect(startTurn(world([finding]), builder, { session: "sess-1", debts }).promptPrefix).toBe(
      `${PREFACE}\n\n${CARGO_TARGET_RULE}`,
    );
    expect(startTurn(world([]), builder, { session: "new", debts }).promptPrefix).toBe(
      `${PREFACE}\n\n${CARGO_TARGET_RULE}`,
    );
  });

  it("fails the turn with RUNTIME_ERROR when the findings query fails", () => {
    const powers = world([]);
    const failing: WorldPowers = {
      ...powers,
      read: {
        ...powers.read,
        query: () => {
          throw new Error("no such view");
        },
      },
    };
    let thrown: unknown;
    try {
      startTurn(failing, builder, { session: "new", debts });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(RuntimeError);
    expect(thrown).toMatchObject({ code: "RUNTIME_ERROR" });
    expect(String(thrown)).toContain("no such view");
  });
});

const seatOf = (role: string) => ({ ...builder, role });

describe("guild/runtime/acp/1 ends every worker turn's prefix with the Cargo target rule", () => {
  it.each(["builder", "verifier", "reviewer", "architect"])(
    "gives a %s the rule on new and stored sessions, with or without debts",
    (role) => {
      const seat = seatOf(role);
      const expected = `${PREFACE}\n\n${CARGO_TARGET_RULE}`;
      expect(startTurn(world([]), seat, { session: "new", debts: [] }).promptPrefix).toBe(expected);
      expect(startTurn(world([finding]), seat, { session: "sess-1", debts }).promptPrefix).toBe(
        expected,
      );
    },
  );

  it.each(["lead", "chief-of-staff", "topic"])("gives a %s no rule", (role) => {
    expect(startTurn(world([]), seatOf(role), { session: "new", debts: [] }).promptPrefix).toBe(
      PREFACE,
    );
  });

  it("names the conditional Cargo case, both effective directories, the stop and the operator guide", () => {
    expect(CARGO_TARGET_RULE).toMatch(/^When the repo builds with Cargo, /);
    expect(CARGO_TARGET_RULE).toContain("take a --target-dir flag as the target itself");
    expect(CARGO_TARGET_RULE).toContain("target_directory and build_directory");
    expect(CARGO_TARGET_RULE).toContain("resolve the real command first");
    expect(CARGO_TARGET_RULE).toContain("same environment and those --config values");
    expect(CARGO_TARGET_RULE).toContain("cannot be established, stop before compiling");
    expect(CARGO_TARGET_RULE).toContain("#cargo-build-targets");
  });
});
