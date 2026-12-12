import {
  ack,
  answer,
  bound,
  compile,
  contract,
  emit,
  guide,
  installation,
  message,
  openOnMiss,
  protocol,
  step,
  t,
  type TelarSpecV1,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import {
  BRIEF_ORIGIN_DENY_REASON,
  GUILD_CLASSES,
  GUILD_ROLES,
  GUILD_ROLE_BINDINGS,
  GUILD_TURNS,
  RESERVED_CLASS_NAMES,
  RESERVED_EVIDENCE_DELEGATION,
  checkNoUserDebts,
  chiefOfStaff,
  evaluateGuildSendPolicy,
  guildInstallation,
  user,
} from "../index.ts";

const toyDone = contract("zero-debt-done", {});
const toyMiss = protocol("toy-miss", {
  states: ["open", "done"],
  start: "open",
  final: ["done"],
  data: {},
  steps: [step("close", { from: "open", to: "done", needs: [answer(chiefOfStaff, toyDone)] })],
});
const ackMsg = message("toy-ack-msg", {
  payload: contract("toy-ack-payload", { text: t.string({ nonEmpty: true }) }),
  template: (p) => guide`${p.text}`,
  ack: ack.read({ within: 1000, onMiss: [openOnMiss(toyMiss, { for: chiefOfStaff, data: {} })] }),
});

function compileToy(proto: ReturnType<typeof protocol>): TelarSpecV1 {
  return compile(
    installation({
      name: "toy-zero-debt",
      roles: [user, chiefOfStaff].map(({ brief: _b, ...r }) => r),
      classes: [],
      root: proto,
      protocols: [proto, toyMiss],
      messages: [ackMsg],
      roster: { seating: {}, caps: {} },
    }),
  );
}

describe("user-zero-debt invariants (ADR 0117)", () => {
  it("compiled guild spec passes checkNoUserDebts with and without federation", () => {
    const standard = guildInstallation(testConfig());
    const federated = guildInstallation(testConfig({ federation: true }));
    expect(checkNoUserDebts(standard, GUILD_TURNS)).toEqual([]);
    expect(checkNoUserDebts(federated, GUILD_TURNS)).toEqual([]);
  });

  it("keeps user role, binding, and reserved-class ownership while delegating reserved classes with evidence", () => {
    const spec = guildInstallation(testConfig());
    expect(GUILD_ROLES.user).toEqual({ view: "all" });
    expect(GUILD_ROLE_BINDINGS.user).toEqual({ by: "all" });
    expect(spec.roles["user"]?.view).toBe("all");
    expect(spec.roles["user"]?.seatLabels).toBeUndefined();
    expect(spec.roles["chief-of-staff"]?.seatLabels).toEqual({ rung: ["chief"] });

    expect(spec.classes["decide-as-user"]).toEqual({
      authorizedRoles: ["chief-of-staff", "user"],
      requires: [],
      admitsImpossible: false,
    });
    expect(GUILD_CLASSES["decide-as-user"]).toEqual(spec.classes["decide-as-user"]);

    for (const cls of RESERVED_CLASS_NAMES) {
      expect(spec.classes[cls]).toEqual({
        authorizedRoles: ["user"],
        delegatedWithEvidence: RESERVED_EVIDENCE_DELEGATION,
        requires: [],
        admitsImpossible: false,
      });
      expect(GUILD_CLASSES[cls]).toEqual(spec.classes[cls]);
    }
  });

  it("moves design-size and seen ladder top rung to chief-of-staff (chief)", () => {
    const spec = guildInstallation(testConfig());
    for (const protoName of ["design-size", "seen"] as const) {
      const topStep = spec.protocols[protoName]?.steps.find((s) => s.from === "asking-2");
      const ansNeed = topStep?.needs.find((n) => n.kind === "answer");
      expect(ansNeed, protoName).toMatchObject({
        kind: "answer",
        roles: ["chief-of-staff"],
        seatLabel: { key: "rung", values: ["chief"] },
      });
    }
  });

  it("checkNoUserDebts flags non-optional user steps, onLimit user bounds, ack-bearing emits to user, and user turns", () => {
    const badAnswer = protocol("bad-answer", {
      states: ["open", "done"],
      start: "open",
      final: ["done"],
      data: {},
      steps: [step("ask-user", { from: "open", to: "done", needs: [answer(user, toyDone)] })],
    });
    expect(checkNoUserDebts(compileToy(badAnswer), {})).toEqual([
      "bad-answer.ask-user: non-optional answer step names user",
    ]);

    const badBound = protocol("bad-bound", {
      states: ["open", "done"],
      start: "open",
      final: ["done"],
      data: {},
      steps: [
        step("loop", {
          from: "open",
          to: "open",
          optional: true,
          needs: [answer(chiefOfStaff, toyDone)],
          bound: bound("loops", { max: 2, onLimit: user }),
        }),
      ],
    });
    expect(checkNoUserDebts(compileToy(badBound), {})).toEqual([
      "bad-bound.bounds.loops: bound onLimit is user",
    ]);

    const badEmit = protocol("bad-emit", {
      states: ["open", "done"],
      start: "open",
      final: ["done"],
      data: {},
      steps: [
        step("notify", {
          from: "open",
          to: "done",
          then: [emit(ackMsg, { to: user, payload: { text: "hi" } })],
        }),
      ],
    });
    expect(checkNoUserDebts(compileToy(badEmit), {})).toEqual([
      "bad-emit.notify: emits ack-bearing message toy-ack-msg to user",
    ]);

    const clean = protocol("clean", {
      states: ["open", "done"],
      start: "open",
      final: ["done"],
      data: {},
      steps: [step("go", { from: "open", to: "done", needs: [answer(chiefOfStaff, toyDone)] })],
    });
    expect(checkNoUserDebts(compileToy(clean), { clean: { open: ["user"] } })).toEqual([
      "clean.open: declared turn includes user",
    ]);
  });

  it("send policy requires brief-clear origin for ask-brief to chief-of-staff or user, and for any message to user", () => {
    const denied = { _tag: "Deny", reason: BRIEF_ORIGIN_DENY_REASON } as const;
    const allowed = { _tag: "Allow" } as const;
    const chiefBase = {
      case: { id: "c-000001", protocol: "conversation" },
      toRole: "chief-of-staff" as const,
      seat: { id: "s-000002", role: "chief-of-staff" as const, labels: {} },
      rendered: "# Headline",
    };

    expect(
      evaluateGuildSendPolicy({
        ...chiefBase,
        subject: {
          _tag: "Message",
          messageKind: "ask-brief",
          origin: { _tag: "Seat", seat: "s-000002", role: "chief-of-staff" },
        },
      }),
    ).toEqual(denied);

    expect(
      evaluateGuildSendPolicy({
        ...chiefBase,
        subject: {
          _tag: "Message",
          messageKind: "ask-brief",
          origin: { _tag: "Step", step: "brief-clear" },
        },
      }),
    ).toEqual(allowed);

    expect(
      evaluateGuildSendPolicy({
        ...chiefBase,
        subject: {
          _tag: "Message",
          messageKind: "conversation-answered",
          origin: { _tag: "Step", step: "user-answers" },
        },
      }),
    ).toEqual(allowed);
  });

  it("chief-of-staff guide limits no-debt to standing states and teaches the waiting-on-you-answer flow", () => {
    const spec = guildInstallation(testConfig());
    const cosGuide = spec.roles["chief-of-staff"]?.guide ?? "";
    expect(cosGuide).not.toContain("Conversation and area answers are never owed");
    expect(cosGuide).toContain(
      "Standing open-area and talking root-conversation answers are never owed",
    );
    expect(cosGuide).toContain("waiting-on-you-answer");
    expect(cosGuide).toContain("ResolveDecision");
    expect(cosGuide).toContain("user-message");
  });
});
