import {
  answer,
  contract,
  protocol,
  step,
  type AnyProtocol,
  type AnyStep,
  type Step,
} from "telar/spec";
import { describe, expect, it, vi } from "vitest";
import { testConfig } from "../../config/index.ts";
import {
  GUILD_TURNS,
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
    expect(checkTurns([withRequired(outcome(), FIXED)], GUILD_TURNS)).toEqual([
      "outcome.building reprove: roles lead are not its turn builder",
      "outcome.building reprove-loop-escalation: roles lead are not its turn builder",
      "outcome.consulting escalate-consulting: roles lead answer a state no role owes",
      "outcome.main-checking escalate-main-checking: roles lead answer a state no role owes",
      "outcome.seen-checking escalate-seen-checking: roles lead answer a state no role owes",
    ]);
  });

  it("admits the installation, with and without federation", () => {
    expect(checkTurns([outcome()], GUILD_TURNS)).toEqual([]);
    expect(() => guildInstallation(testConfig())).not.toThrow();
    expect(() => guildInstallation(testConfig({ federation: true }))).not.toThrow();
  });

  it("refuses merge-requested declared as the host's: the lead's Reopen moves it (ADR 0094)", () => {
    const violations = checkTurns([outcome()], {
      outcome: { ...OUTCOME_TURNS, "merge-requested": "system" },
    });
    expect(violations).toContain(
      "outcome.merge-requested reopen-merge-requested: roles lead answer a state no role owes",
    );
  });

  it("refuses an open state with no declared turn, even when one role answers every step", () => {
    const proto = toy(
      step("build", { from: "open", to: "done", needs: [answer(builder, done)] }),
      step("design", { from: "open", to: "done", needs: [answer(architect, done)] }),
    );
    expect(checkTurns([proto], {})).toEqual(["toy.open: no declared turn"]);
    expect(checkTurns([proto], { toy: { open: ["builder"] } })).toEqual([
      "toy.open design: roles architect are not its turn builder",
    ]);
  });

  it("refuses at admission a hold whose drop lost its optional flag: the host moves holding", async () => {
    vi.resetModules();
    vi.doMock("../lib/hold.ts", async (original) => {
      const hold = await original<{
        readonly holdProtocol: (projectIds: readonly string[]) => AnyProtocol;
      }>();
      return {
        ...hold,
        holdProtocol: (projectIds: readonly string[]) =>
          withRequired(hold.holdProtocol(projectIds), ["drop"]),
      };
    });
    try {
      const fresh = await import("../index.ts");
      const config = await import("../../config/index.ts");
      expect(() => fresh.guildInstallation(config.testConfig())).toThrow(
        "hold.holding drop: roles chief-of-staff answer a state no role owes",
      );
    } finally {
      vi.doUnmock("../lib/hold.ts");
      vi.resetModules();
    }
  });

  it("refuses a required answer in a declared system state and passes it once optional", () => {
    const required = step("stop", { from: "open", to: "done", needs: [answer(lead, done)] });
    expect(checkTurns([toy(required)], { toy: { open: "system" } })).toEqual([
      "toy.open stop: roles lead answer a state no role owes",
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
