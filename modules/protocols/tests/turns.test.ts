import {
  answer,
  contract,
  protocol,
  step,
  type AnyProtocol,
  type AnyStep,
  type Step,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import {
  OUTCOME_TURNS,
  architect,
  builder,
  checkTurns,
  guildInstallation,
  lead,
  outcomeProtocol,
  projectOutcomeConfig,
} from "../index.ts";

const outcome = (): AnyProtocol =>
  outcomeProtocol({
    defaultMaxExchanges: 20,
    projectMaxExchanges: {},
    projection: projectOutcomeConfig(testConfig()),
  });

/** The lead steps c-000616 made optional: required, they answer states another seat or the host moves. */
const FIXED = [
  "reprove",
  "reprove-loop-escalation",
  "escalate-consulting",
  "escalate-main-checking",
  "escalate-seen-checking",
];

const withRequired = (proto: AnyProtocol, names: readonly string[]): AnyProtocol => {
  const required = (s: AnyStep): AnyStep => {
    if (!names.includes(s.name)) return s;
    const { optional: _dropped, ...rest } = s;
    return rest;
  };
  const [first, ...rest] = proto.steps;
  return { ...proto, steps: [required(first), ...rest.map(required)] };
};

const done = contract("turn-done", {});
type ToyStep = Step<string, "open" | "done", "open" | "done">;
const toy = (...steps: [ToyStep, ...ToyStep[]]): AnyProtocol =>
  protocol("toy", { states: ["open", "done"], start: "open", final: ["done"], data: {}, steps });

describe("checkTurns", () => {
  it("refuses the shape before c-000616: the five lead steps answer states the lead does not move", () => {
    expect(checkTurns([withRequired(outcome(), FIXED)], { outcome: OUTCOME_TURNS })).toEqual([
      "outcome.building reprove: roles lead are not its turn builder",
      "outcome.building reprove-loop-escalation: roles lead are not its turn builder",
      "outcome.consulting escalate-consulting: roles lead answer a state the host moves",
      "outcome.main-checking escalate-main-checking: roles lead answer a state the host moves",
      "outcome.seen-checking escalate-seen-checking: roles lead answer a state the host moves",
    ]);
  });

  it("admits the installation, with and without federation", () => {
    expect(checkTurns([outcome()], { outcome: OUTCOME_TURNS })).toEqual([]);
    expect(() => guildInstallation(testConfig())).not.toThrow();
    expect(() => guildInstallation(testConfig({ federation: true }))).not.toThrow();
  });

  it("refuses merge-requested declared as the host's: the lead's Reopen moves it (ADR 0094)", () => {
    const violations = checkTurns([outcome()], {
      outcome: { ...OUTCOME_TURNS, "merge-requested": "system" },
    });
    expect(violations).toContain(
      "outcome.merge-requested reopen-merge-requested: roles lead answer a state the host moves",
    );
  });

  it("refuses an undeclared state whose required answers share no role", () => {
    const proto = toy(
      step("build", { from: "open", to: "done", needs: [answer(builder, done)] }),
      step("design", { from: "open", to: "done", needs: [answer(architect, done)] }),
    );
    expect(checkTurns([proto], {})).toEqual([
      "toy.open: no one role answers build (builder), design (architect)",
    ]);
  });

  it("refuses a required answer in a declared system state and passes it once optional", () => {
    const required = step("stop", { from: "open", to: "done", needs: [answer(lead, done)] });
    expect(checkTurns([toy(required)], { toy: { open: "system" } })).toEqual([
      "toy.open stop: roles lead answer a state the host moves",
    ]);
    const optional = step("stop", {
      from: "open",
      to: "done",
      optional: true,
      needs: [answer(lead, done)],
    });
    expect(checkTurns([toy(optional)], { toy: { open: "system" } })).toEqual([]);
  });
});
