import type { TelarSpecV1 } from "telar/spec";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { scenario, scenarioId } from "../index.ts";
import { invalidLines, isolatedTelarEnv, telarTest } from "./telar.ts";

function checkSpecInTelar(spec: unknown, id: string) {
  const doc = {
    format: "telar.scenario/1",
    id: `t9/${id}`,
    title: id,
    spec,
    steps: [
      {
        input: {
          kind: "open",
          protocol: "conversation",
          data: { kind: "subject", title: "T", doneWhen: "D", area: "core", notes: [] },
          as: "c1",
        },
      },
    ],
  };
  return telarTest([doc]);
}

describe("guildInstallation pinned telar test", () => {
  it("admits the protocol.acks override in pinned telar test", () => {
    const baseSpec = guildInstallation(testConfig());
    const conv = baseSpec.protocols["conversation"];
    expect(conv).toBeDefined();
    if (conv === undefined) return;

    const withOverride: TelarSpecV1 = {
      ...baseSpec,
      protocols: {
        ...baseSpec.protocols,
        conversation: {
          ...conv,
          acks: {
            "ask-brief": {
              kind: "read",
              within: 60_000,
              onMiss: [{ kind: "redeliver" }],
            },
          },
        },
      },
    };
    const okSc = scenario({
      id: scenarioId("t9/protocol-ack-override"),
      title: "protocol.acks override compiles and passes pinned telar test",
      spec: withOverride,
    })
      .open("$c1", {
        protocol: "conversation",
        data: { kind: "subject", title: "Override", doneWhen: "Done", area: "core", notes: [] },
      })
      .build();
    expect(invalidLines(checkSpecInTelar(okSc.spec, "override"))).toEqual([]);
  });

  it("refuses a zero ack within and a reserved ack schema in pinned telar test", () => {
    const baseSpec = guildInstallation(testConfig());
    const askBrief = baseSpec.messages["ask-brief"];
    expect(askBrief).toBeDefined();
    if (askBrief === undefined) return;

    const zeroWithin = {
      ...baseSpec,
      messages: {
        ...baseSpec.messages,
        "ask-brief": { ...askBrief, ack: { ...askBrief.ack, within: 0 } },
      },
    };
    const resZero = checkSpecInTelar(zeroWithin, "zero-within");
    expect(invalidLines(resZero)).not.toEqual([]);
    expect(resZero.stderr).toMatch(/within|minimum/i);

    const reservedAckSchema = {
      ...baseSpec,
      schemas: { ...baseSpec.schemas, ack: { kind: "string", nonEmpty: true } },
    };
    const resReserved = checkSpecInTelar(reservedAckSchema, "reserved-ack");
    expect(invalidLines(resReserved)).not.toEqual([]);
    expect(resReserved.stderr).toContain("schemas.ack");
  });

  it("refuses a missed-ack open without toRole or with an extra dataMap key in pinned telar test", () => {
    const baseSpec = guildInstallation(testConfig());
    const askBrief = baseSpec.messages["ask-brief"];
    expect(askBrief).toBeDefined();
    if (askBrief === undefined) return;

    const missingToRole = {
      ...baseSpec,
      messages: {
        ...baseSpec.messages,
        "ask-brief": {
          ...askBrief,
          ack: {
            kind: "read",
            within: 1000,
            onMiss: [
              {
                kind: "open",
                protocol: "missed-ack",
                forRole: "chief-of-staff",
                dataMap: { message: { $message: "id" }, messageKind: { $message: "kind" } },
              },
            ],
          },
        },
      },
    };
    const resMissing = checkSpecInTelar(missingToRole, "missing-torole");
    expect(invalidLines(resMissing)).not.toEqual([]);
    expect(resMissing.stderr).toContain("toRole");

    const extraDataMapKey = {
      ...baseSpec,
      messages: {
        ...baseSpec.messages,
        "ask-brief": {
          ...askBrief,
          ack: {
            kind: "read",
            within: 1000,
            onMiss: [
              {
                kind: "open",
                protocol: "missed-ack",
                forRole: "chief-of-staff",
                dataMap: {
                  message: { $message: "id" },
                  messageKind: { $message: "kind" },
                  toRole: { $message: "toRole" },
                  bogus: { $literal: "extra" },
                },
              },
            ],
          },
        },
      },
    };
    const resExtra = checkSpecInTelar(extraDataMapKey, "extra-key");
    expect(invalidLines(resExtra)).not.toEqual([]);
    expect(resExtra.stderr).toContain("bogus");

    const shortIdField = {
      ...baseSpec,
      schemas: {
        ...baseSpec.schemas,
        "missed-ack-data": {
          kind: "struct",
          fields: {
            message: { schema: { kind: "string", nonEmpty: true, maxLength: 10 } },
            messageKind: { schema: { kind: "string", nonEmpty: true } },
            toRole: { schema: { kind: "string", nonEmpty: true } },
          },
        },
      },
    };
    const resShort = checkSpecInTelar(shortIdField, "short-id");
    expect(invalidLines(resShort)).not.toEqual([]);
    expect(resShort.stderr).toContain("22");
  });

  it("strips TELAR_SEAT and isolates all four XDG dirs in telarTest", () => {
    const env = isolatedTelarEnv("/tmp/scratch-dir", {
      PATH: "/usr/bin",
      TELAR_SEAT: "live-inst/s-000001",
    });
    expect("TELAR_SEAT" in env).toBe(false);
    expect(env["XDG_CONFIG_HOME"]).toBe("/tmp/scratch-dir/.xdg-config");
    expect(env["XDG_DATA_HOME"]).toBe("/tmp/scratch-dir/.xdg-data");
    expect(env["XDG_STATE_HOME"]).toBe("/tmp/scratch-dir/.xdg-state");
    expect(env["XDG_CACHE_HOME"]).toBe("/tmp/scratch-dir/.xdg-cache");

    const prevSeat = process.env["TELAR_SEAT"];
    process.env["TELAR_SEAT"] = "live-inst/s-000099";
    try {
      expect(
        invalidLines(checkSpecInTelar(guildInstallation(testConfig()), "seat-isolated")),
      ).toEqual([]);
    } finally {
      if (prevSeat === undefined) delete process.env["TELAR_SEAT"];
      else process.env["TELAR_SEAT"] = prevSeat;
    }
  });
});
