import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { areaId, testConfig, testConfigInput } from "../../config/index.ts";
import {
  guildInstallation,
  positiveInt,
  schemaName,
  protocolName,
  roleName,
  stringSchema,
  type TelarSpecV1,
} from "../../protocols/index.ts";
import {
  invokeTelar,
  resolvePinnedTelarBin,
  scenario,
  scenarioId,
  storyId,
  storyScenario,
  telarRunArgs,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function checkSpecInTelar(
  bin: ReturnType<typeof resolvePinnedTelarBin>,
  spec: unknown,
  id: string,
) {
  const dir = mkdtempSync(path.join(tmpdir(), "telar-ack-check-"));
  try {
    const file = path.join(dir, `${id}.scenario.json`);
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
    writeFileSync(file, JSON.stringify(doc));
    return invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("guildInstallation pinned telar check scenario", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("admits compiled guildInstallation with two-area shared bounds in pinned telar check scenario", () => {
    const base = testConfigInput();
    const admitted = testConfig({
      accounts: base.accounts.map((a) =>
        a.allowedAreas ? { ...a, allowedAreas: [areaId("alpha"), areaId("beta")] } : a,
      ),
      areas: [
        {
          id: areaId("alpha"),
          overrides: { maxExchangesPerConversation: 2 },
        },
        {
          id: areaId("beta"),
          overrides: { maxExchangesPerConversation: 50 },
        },
      ],
      projects: [],
    });
    const probe = storyScenario({
      id: scenarioId("t5/guild-spec-check"),
      title: "Compiled guildInstallation passes pinned telar check scenario",
      stories: [storyId("story-1")],
      origin: {
        kind: "compiled-from-config",
        config: admitted,
      },
    })
      .open(
        "$c1",
        {
          protocol: "conversation",
          data: {
            kind: "subject",
            title: "Check spec",
            doneWhen: "Admitted by telar",
            area: "beta",
            notes: [],
          },
        },
        { expect: { states: { $c1: "talking" }, phases: { $c1: "open" } } },
      )
      .build();

    const dir = mkdtempSync(path.join(tmpdir(), "telar-guild-spec-"));
    try {
      const file = path.join(dir, "guild-spec.scenario.json");
      writeFileSync(file, JSON.stringify(probe));
      expect(invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT }).exitCode).toBe(0);
      const { runArgs } = telarRunArgs(probe, dir);
      expect(
        invokeTelar(bin, ["scenario", "run", ...runArgs, file], { cwd: REPO_ROOT }).exitCode,
      ).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("admits protocol.acks override and refuses invalid ack specs in pinned telar check scenario", () => {
    const baseSpec = guildInstallation(testConfig()).spec;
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
              within: positiveInt(60_000),
              onMiss: [{ kind: "redeliver" }],
            },
          },
        },
      },
    };
    const okSc = scenario({
      id: scenarioId("t9/protocol-ack-override"),
      title: "protocol.acks override compiles and passes pinned telar check",
      spec: withOverride,
    })
      .open("$c1", {
        protocol: "conversation",
        data: { kind: "subject", title: "Override", doneWhen: "Done", area: "core", notes: [] },
      })
      .build();
    expect(checkSpecInTelar(bin, okSc.spec, "override").exitCode).toBe(0);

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
    const resZero = checkSpecInTelar(bin, zeroWithin, "zero-within");
    expect(resZero.exitCode).not.toBe(0);
    expect(resZero.stderr).toMatch(/within|minimum/i);

    const reservedAckSchema = {
      ...baseSpec,
      schemas: { ...baseSpec.schemas, ack: stringSchema({ nonEmpty: true }) },
    };
    const resReserved = checkSpecInTelar(bin, reservedAckSchema, "reserved-ack");
    expect(resReserved.exitCode).not.toBe(0);
    expect(resReserved.stderr).toContain("schemas.ack");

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
    const resMissing = checkSpecInTelar(bin, missingToRole, "missing-torole");
    expect(resMissing.exitCode).not.toBe(0);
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
    const resExtra = checkSpecInTelar(bin, extraDataMapKey, "extra-key");
    expect(resExtra.exitCode).not.toBe(0);
    expect(resExtra.stderr).toContain("bogus");

    const shortIdField = {
      ...baseSpec,
      schemas: {
        ...baseSpec.schemas,
        "missed-ack-data": {
          kind: "struct",
          fields: {
            message: { schema: stringSchema({ nonEmpty: true, maxLength: positiveInt(10) }) },
            messageKind: { schema: stringSchema({ nonEmpty: true }) },
            toRole: { schema: stringSchema({ nonEmpty: true }) },
          },
        },
      },
    };
    const resShort = checkSpecInTelar(bin, shortIdField, "short-id");
    expect(resShort.exitCode).not.toBe(0);
    expect(resShort.stderr).toContain("22");
  });

  it("lets the role named in the miss policy answer the missed-ack debt", () => {
    const leadSpec = guildInstallation(testConfig(), {
      messages: {
        "brief-returned": {
          payload: schemaName("brief-returned-payload"),
          template: "{{missing}}",
          ack: {
            kind: "read",
            within: positiveInt(1_000),
            onMiss: [
              { kind: "redeliver" },
              {
                kind: "open",
                protocol: protocolName("missed-ack"),
                forRole: roleName("lead"),
                dataMap: {
                  message: { $message: "id" },
                  messageKind: { $message: "kind" },
                  toRole: { $message: "toRole" },
                },
              },
            ],
          },
        },
      },
    }).spec;

    const dir = mkdtempSync(path.join(tmpdir(), "telar-missed-ack-lead-"));
    try {
      const file = path.join(dir, "lead-missed-ack.scenario.json");
      const doc = {
        format: "telar.scenario/1",
        id: "t9/missed-ack-lead-answer",
        title: "A miss policy opens a missed-ack case that lead can answer",
        spec: leadSpec,
        world: { clockStart: "2026-01-01T00:00:00Z" },
        steps: [
          {
            input: {
              kind: "open",
              protocol: "conversation",
              data: {
                kind: "subject",
                title: "Lead miss",
                doneWhen: "Done",
                area: "core",
                notes: [],
              },
              as: "c1",
            },
          },
          { input: { kind: "bind-seat", binding: "all", role: "chief-of-staff", as: "cos" } },
          {
            input: {
              kind: "message",
              case: "$c1",
              seat: "$cos",
              toRole: "chief-of-staff",
              messageKind: "brief-returned",
              payload: { missing: "Missing rollback plan" },
            },
          },
          { input: { kind: "clock", advanceMs: 1_001 } },
          {
            input: { kind: "clock", advanceMs: 1_001 },
            bind: { ma: { kind: "case", protocol: "missed-ack" } },
            expect: {
              states: { $ma: "handling" },
              trail: {
                scope: "step",
                contains: [{ kind: "case-opened", protocol: "missed-ack", for_role: "lead" }],
              },
            },
          },
          { input: { kind: "bind-seat", binding: "case", role: "lead", case: "$ma", as: "lead" } },
          {
            input: {
              kind: "answer",
              case: "$ma",
              seat: "$lead",
              payload: { _tag: "Handled", note: "Lead followed up on missed ack" },
            },
            expect: { states: { $ma: "closed" }, phases: { $ma: "closed" } },
          },
        ],
      };
      writeFileSync(file, JSON.stringify(doc));
      const check = invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT });
      expect(check.exitCode, check.stderr).toBe(0);
      const { runArgs } = telarRunArgs(doc, dir);
      const run = invokeTelar(bin, ["scenario", "run", ...runArgs, file], {
        cwd: REPO_ROOT,
      });
      expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
