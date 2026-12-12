import { createHash } from "node:crypto";
import {
  answer,
  anyOf,
  compile,
  contract,
  fields,
  installation,
  protocol,
  step,
  t,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import {
  GATE_PROMOTION_PROTOCOL_NAME,
  GATE_PROMOTION_TURNS,
  PROMOTED_GUILD_CHECKS,
  architect,
  guildCheck,
  guildClasses,
  guildInstallation,
  guildRoles,
  isPromotedGuildCheck,
  lead,
  type GatePromotion,
} from "../index.ts";

const sha256 = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

const ESTABLISHED_GUILD_CHECKS = [
  "ci.green",
  "github.merged",
  "guild.delegation-target",
  "guild.prior-resolutions-cover",
  "guild.prior-resolutions-fixed",
  "guild.unresolved-verdicts-exhausted",
  "health.no-regression",
  "instance.case",
  "production.seen",
  "release.published",
  "result.prod-size",
] as const;

describe("guildCheck advisory-by-default and gate-promotion protocol", () => {
  it("lists exactly the eleven established guild checks as grandfathered in PROMOTED_GUILD_CHECKS", () => {
    expect(Object.keys(PROMOTED_GUILD_CHECKS).toSorted()).toEqual([...ESTABLISHED_GUILD_CHECKS]);
    for (const id of ESTABLISHED_GUILD_CHECKS) {
      expect(PROMOTED_GUILD_CHECKS[id]).toEqual({ kind: "grandfathered" });
      expect(isPromotedGuildCheck(id)).toBe(true);
    }
    expect(isPromotedGuildCheck("guild.brand-new-check")).toBe(false);
  });

  it("defaults unlisted checks to advisory: true and omits advisory once promoted, changing the spec hash", () => {
    const cfg = testConfig();
    const probeInput = contract("unit-probe-input", { target: t.string({ nonEmpty: true }) });
    const probeDone = contract("unit-probe-done", t.tagged("Done", {}));
    const probeData = fields({ target: t.string({ nonEmpty: true }) });

    const makeProbe = (promotedChecks?: Readonly<Record<string, GatePromotion>>) => {
      const checkNode = guildCheck(
        "guild.unit-probe",
        { input: probeInput },
        promotedChecks !== undefined ? { promotedChecks } : undefined,
      );
      return protocol("unit-probe", {
        states: ["open", "done"],
        start: "open",
        final: ["done"],
        data: probeData,
        steps: [
          step("finish", {
            from: "open",
            to: "done",
            needs: [answer(lead, probeDone), checkNode({ target: probeData.target })],
          }),
        ],
      });
    };

    const advisorySpec = guildInstallation(cfg, { extraProtocols: [makeProbe()] });
    expect(advisorySpec.checks["guild.unit-probe"]?.advisory).toBe(true);

    const promotedChecks: Readonly<Record<string, GatePromotion>> = {
      ...PROMOTED_GUILD_CHECKS,
      "guild.unit-probe": {
        kind: "promoted",
        case: "c-000010",
        decision: "f-000020#0",
        evidence: [{ kind: "case", id: "c-000005", title: "Real passing case" }],
      },
    };
    const gatingSpec = guildInstallation(cfg, {
      extraProtocols: [makeProbe(promotedChecks)],
      promotedChecks,
    });
    expect(gatingSpec.checks["guild.unit-probe"]?.advisory).toBeUndefined();

    expect(sha256(advisorySpec)).not.toBe(sha256(gatingSpec));
  });

  it("refuses placing a new advisory guildCheck inside anyOf during compile", () => {
    const probeInput = contract("any-probe-input", { target: t.string({ nonEmpty: true }) });
    const probeDone = contract("any-probe-done", t.tagged("Done", {}));
    const probeData = fields({ target: t.string({ nonEmpty: true }) });
    const advisoryGate = guildCheck("guild.anyof-probe", { input: probeInput });
    const proto = protocol("anyof-probe", {
      states: ["open", "done"],
      start: "open",
      final: ["done"],
      data: probeData,
      steps: [
        step("finish", {
          from: "open",
          to: "done",
          needs: [anyOf(answer(lead, probeDone), advisoryGate({ target: probeData.target }))],
        }),
      ],
    });
    expect(() =>
      compile(
        installation({
          name: "probe",
          roles: guildRoles,
          classes: guildClasses,
          root: proto,
          protocols: [proto],
          messages: [],
          roster: { seating: {}, caps: {}, grants: {} },
        }),
      ),
    ).toThrow(/advisory/i);
  });

  it("compiles gate-promotion protocol and root-conversation ProposeGatePromotion without adding required conversation fields", () => {
    const spec = guildInstallation(testConfig());
    const gp = spec.protocols[GATE_PROMOTION_PROTOCOL_NAME];
    expect(gp).toBeDefined();
    expect(gp?.states).toEqual(["reviewing", "promoted", "kept-advisory"]);
    expect(gp?.final).toEqual(["promoted", "kept-advisory"]);
    expect(GATE_PROMOTION_TURNS).toEqual({ reviewing: ["architect"] });
    expect(gp?.display?.sections).toEqual([
      { view: "decisions", args: { case: "$case" }, show: ["ts", "role", "decision"], limit: 3 },
    ]);

    const promotionDecisionSchema = spec.schemas["promotion-decision"];
    expect(promotionDecisionSchema?.kind).toBe("struct");
    if (promotionDecisionSchema?.kind === "struct") {
      const evidenceSchema = promotionDecisionSchema.fields["evidence"]?.schema;
      expect(evidenceSchema?.kind).toBe("array");
      if (evidenceSchema?.kind === "array") {
        expect(evidenceSchema.nonEmpty).toBe(true);
        expect(evidenceSchema.item).toEqual({ kind: "ref", schema: "promotion-case-ref" });
      }
    }
    const promotionCaseRefSchema = spec.schemas["promotion-case-ref"];
    expect(promotionCaseRefSchema?.kind).toBe("struct");
    if (promotionCaseRefSchema?.kind === "struct") {
      expect(promotionCaseRefSchema.fields["kind"]?.schema).toMatchObject({
        kind: "literal",
        value: "case",
      });
      expect(promotionCaseRefSchema.fields["id"]?.schema).toMatchObject({
        kind: "string",
        brand: "CaseRef",
        nonEmpty: true,
      });
    }

    const conv = spec.protocols["conversation"];
    expect(conv?.children).toContain(GATE_PROMOTION_PROTOCOL_NAME);
    const proposeStep = conv?.steps.find((s) => s.name === "propose-gate-promotion");
    expect(proposeStep?.optional).toBe(true);
    expect(proposeStep?.from).toBe("talking");
    expect(proposeStep?.to).toBe("talking");

    const esc = spec.protocols["escalation"];
    expect(esc?.steps.find((s) => s.name === "propose-gate-promotion")).toBeUndefined();

    const archBrief = architect.brief;
    expect(
      archBrief !== undefined && !Array.isArray(archBrief)
        ? Object.hasOwn(archBrief, GATE_PROMOTION_PROTOCOL_NAME)
        : false,
    ).toBe(true);
  });
});
