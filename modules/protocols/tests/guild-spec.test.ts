import * as Effect from "effect/Effect";
import { describe, expect, it } from "vitest";
import {
  areaId,
  providerId,
  repoRelativePath,
  testConfig,
  testConfigInput,
} from "../../config/index.ts";
import type { GuildRole } from "../../primitives/index.ts";
import * as protocolsSurface from "../index.ts";
import {
  APPROVED_USER_MESSAGE_STEPS,
  BRIEF_ORIGIN_DENY_REASON,
  CONVERSATION_FIELD_TABLE,
  GUILD_CLASSES,
  GUILD_PROTOCOL_HEAD_FIELDS,
  GUILD_ROLES,
  MissingCaseHeadError,
  caseHead,
  compileConversationFields,
  composeGuildSendPolicy,
  defineReservedClass,
  evaluateGuildSendPolicy,
  guildInstallation,
  type AskSpecMap,
  type DecideSpecMap,
} from "../index.ts";

const RETIRED_WORDS = ["hub", "notice", "callback", "tell", "wake", "card", "lane"] as const;

const twoAreaInput = (alphaMax: number) =>
  testConfigInput({
    accounts: testConfigInput().accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("alpha"), areaId("beta")] } : a,
    ),
    areas: [
      {
        id: areaId("alpha"),
        overrides: { maxExchangesPerConversation: alphaMax },
      },
      { id: areaId("beta"), overrides: { maxExchangesPerConversation: 50 } },
    ],
    projects: [],
  });

describe("guildInstallation, roles, classes, and field tables", () => {
  it("projects area-scoped exchanges bounds into cases and keeps casesHash/rosterHash strictly separated", () => {
    const baseInput = twoAreaInput(2);
    const baseCompiled = guildInstallation(testConfig(baseInput));
    expect(baseCompiled.spec.protocols["conversation"]?.bounds?.["exchanges"]).toEqual({
      max: 50,
      byField: { field: "area", values: { alpha: 2, beta: 50 } },
      onLimit: "chief-of-staff",
    });

    const modelEdited = guildInstallation(
      testConfig({
        ...baseInput,
        seating: {
          ...baseInput.seating,
          "chief-of-staff": {
            provider: providerId("provider-a"),
            model: "model-v2",
            effort: "high",
          },
        },
      }),
    );
    expect(modelEdited.version.casesHash).toBe(baseCompiled.version.casesHash);
    expect(modelEdited.version.rosterHash).not.toBe(baseCompiled.version.rosterHash);

    const boundEdited = guildInstallation(testConfig(twoAreaInput(4)));
    expect(boundEdited.version.casesHash).not.toBe(baseCompiled.version.casesHash);
    expect(boundEdited.version.rosterHash).toBe(baseCompiled.version.rosterHash);
  });

  it("derives openData, data, and engineManagedFields from one table with zero drift", () => {
    for (const [compiled, table] of [
      [compileConversationFields(), CONVERSATION_FIELD_TABLE],
    ] as const) {
      expect([compiled.openData.kind, compiled.data.kind]).toEqual(["struct", "struct"]);
      if (compiled.openData.kind === "struct" && compiled.data.kind === "struct") {
        for (const [k, spec] of Object.entries(table)) {
          expect(Object.hasOwn(compiled.data.fields, k)).toBe(true);
          expect(Object.hasOwn(compiled.openData.fields, k)).toBe(spec.owner === "caller");
          expect(Object.hasOwn(compiled.engineManagedFields, k)).toBe(spec.owner === "engine");
        }
      }
    }
    for (const shadow of [
      "ConversationOpenDataSchema",
      "ConversationDataSchema",
      "OutcomeOpenDataSchema",
      "OutcomeDataSchema",
    ]) {
      expect(shadow in protocolsSurface, `${shadow} must not duplicate field tables`).toBe(false);
    }
  });

  it("forbids away delegation on reserved classes, retired roles, retired vocabulary, and non-admitted configs", () => {
    // @ts-expect-error retired role words are rejected by GuildRole
    const badRole: GuildRole = "hub";
    expect(typeof badRole).toBe("string");

    const badDecideMap: DecideSpecMap = {
      DecideNonReserved: { step: "decide-non-reserved", class: "decide-as-user" },
      // @ts-expect-error DecideSpend must pair with money, never decide-as-user
      DecideSpend: { step: "decide-money", class: "decide-as-user" },
      DecideCredential: { step: "decide-credentials", class: "credentials" },
      DecideExternalMessage: { step: "decide-people", class: "people" },
      DecideIrreversible: { step: "decide-irreversible", class: "irreversible" },
    };
    const badAskMap: AskSpecMap = {
      AskNonReserved: { step: "ask-non-reserved", class: "decide-as-user" },
      AskSpend: { step: "ask-money", class: "money" },
      // @ts-expect-error AskCredential must pair with credentials, never money
      AskCredential: { step: "ask-credentials", class: "money" },
      AskExternalMessage: { step: "ask-people", class: "people" },
      AskIrreversible: { step: "ask-irreversible", class: "irreversible" },
    };
    expect([badDecideMap, badAskMap]).toHaveLength(2);

    expect(() =>
      defineReservedClass({
        authorizedRoles: ["user"],
        // @ts-expect-error reserved classes forbid delegatedWhenAway
        delegatedWhenAway: [{ role: "chief-of-staff", forRole: "user" }],
      }),
    ).toThrow(/forbid delegatedWhenAway/);

    for (const reserved of ["money", "credentials", "people", "irreversible"] as const) {
      expect(GUILD_CLASSES[reserved].delegatedWhenAway).toBeUndefined();
      expect(GUILD_CLASSES[reserved].authorizedRoles).toEqual(["user"]);
    }
    expect(GUILD_CLASSES["decide-as-user"].delegatedWhenAway).toEqual([
      { role: "chief-of-staff", forRole: "user" },
    ]);
    expect(Object.keys(GUILD_ROLES).toSorted()).toEqual([
      "architect",
      "builder",
      "chief-of-staff",
      "lead",
      "maintainer",
      "reviewer",
      "user",
      "verifier",
    ]);

    const compiled = guildInstallation(testConfig());
    const tokens = [
      compiled.spec.name,
      ...Object.keys(compiled.spec.roles),
      ...Object.keys(compiled.spec.classes),
      ...Object.keys(compiled.spec.schemas),
      ...Object.keys(compiled.spec.messages),
      ...Object.values(compiled.spec.messages).map((m) => m.template),
      ...Object.keys(compiled.spec.protocols),
      ...Object.values(compiled.spec.protocols).flatMap((p) => [
        ...p.states,
        ...p.steps.map((s) => s.name),
      ]),
    ];
    for (const token of tokens) {
      for (const word of RETIRED_WORDS) {
        expect(new RegExp(`\\b${word}\\b`, "i").test(token), `${token} matched ${word}`).toBe(
          false,
        );
      }
    }

    const fakeConfig: unknown = { data: testConfig().data, projects: [], raw: testConfig().raw };
    expect(() => {
      Reflect.apply(guildInstallation, undefined, [fakeConfig]);
    }).toThrow(TypeError);
  });

  it("annotates every leaf field in every guild answer schema with description and audience", () => {
    const compiled = guildInstallation(testConfig());
    const schemas = compiled.spec.schemas;
    const missing: string[] = [];
    const seen = new Set<string>();
    const walk = (node: protocolsSurface.TypeSchema, at: string): void => {
      if (
        node.kind === "string" ||
        node.kind === "number" ||
        node.kind === "boolean" ||
        node.kind === "enum"
      ) {
        if (!node.description || !node.audience) missing.push(at);
      } else if (node.kind === "array") {
        walk(node.item, `${at}[]`);
      } else if (node.kind === "struct") {
        for (const [k, f] of Object.entries(node.fields)) {
          if (k === "_tag") continue;
          walk(f.schema, `${at}.${k}`);
        }
      } else if (node.kind === "union") {
        for (const [k, v] of Object.entries(node.variants)) walk(v, `${at}<${k}>`);
      } else if (node.kind === "ref" && !seen.has(node.schema)) {
        seen.add(node.schema);
        const target = schemas[node.schema];
        if (target !== undefined) walk(target, `${at}->${node.schema}`);
      }
    };
    const shapes = new Set<string>();
    const collectNeeds = (needs: readonly protocolsSurface.NeedDecl[]): void => {
      for (const n of needs) {
        if (n.kind === "answer") shapes.add(n.shape);
        else if (n.kind === "any") collectNeeds(n.of);
      }
    };
    for (const proto of Object.values(compiled.spec.protocols)) {
      for (const step of proto.steps) collectNeeds(step.needs);
    }
    expect(shapes.has("clarity-answer")).toBe(true);
    for (const shape of shapes) {
      const root = schemas[shape];
      expect(root, shape).toBeDefined();
      if (root !== undefined) walk(root, shape);
    }
    expect(missing).toEqual([]);

    const conv = compiled.spec.protocols["conversation"];
    expect(conv).toBeDefined();
    if (conv !== undefined) {
      const toWaiting = conv.steps.filter((s) => s.to === "waiting-on-you");
      expect(toWaiting.map((s) => [s.name, s.from])).toEqual([["brief-clear", "checking-brief"]]);
      for (const askStep of conv.steps.filter((s) => s.name.startsWith("ask-"))) {
        expect(askStep.to).toBe("checking-brief");
      }
    }
    expect(schemas["std-brief"]).toMatchObject({
      kind: "struct",
      fields: { recommendation: { schema: { kind: "ref", schema: "brief-recommendation" } } },
    });
    expect(schemas["conversation-data"]).toMatchObject({
      kind: "struct",
      fields: { pendingBrief: { schema: { kind: "ref", schema: "std-brief" } } },
    });
    expect(schemas["clarity-open"]).toMatchObject({
      kind: "struct",
      fields: { input: { schema: { kind: "ref", schema: "std-brief" } } },
    });
    expect(Object.keys(compiled.spec.checks).filter((k) => k.endsWith(".rung"))).toEqual([]);
    expect(Object.keys(schemas).filter((k) => k.endsWith("-rung-args"))).toEqual([]);
    expect(Object.hasOwn(schemas, "ack")).toBe(false);
    expect(compiled.spec.messages["ask-brief"]?.ack).toEqual({
      kind: "read",
      within: 14_400_000,
      onMiss: [
        { kind: "redeliver" },
        {
          kind: "open",
          protocol: "missed-ack",
          forRole: "chief-of-staff",
          dataMap: {
            message: { $message: "id" },
            messageKind: { $message: "kind" },
            toRole: { $message: "toRole" },
          },
        },
      ],
    });
    expect(compiled.spec.messages["brief-returned"]?.ack).toEqual({
      kind: "answer",
      shape: "ack",
      within: 3_600_000,
      onMiss: [
        { kind: "redeliver" },
        {
          kind: "open",
          protocol: "missed-ack",
          forRole: "chief-of-staff",
          dataMap: {
            message: { $message: "id" },
            messageKind: { $message: "kind" },
            toRole: { $message: "toRole" },
          },
        },
      ],
    });
    const missedAck = compiled.spec.protocols["missed-ack"];
    expect(missedAck).toBeDefined();
    expect(missedAck?.states).toEqual(["open", "handling", "closed"]);
    expect(missedAck?.start).toBe("open");
    expect(missedAck?.final).toEqual(["closed"]);
    expect(schemas["missed-ack-open-data"]).toEqual({
      kind: "struct",
      fields: {
        message: { schema: { kind: "string", nonEmpty: true } },
        messageKind: { schema: { kind: "string", nonEmpty: true } },
        toRole: { schema: { kind: "string", nonEmpty: true } },
      },
    });
  });

  it("always emits hooks.send whether or not config.sendHook is set", () => {
    expect(guildInstallation(testConfig()).spec.hooks).toEqual({ send: "guild.send" });
    const withHook = testConfig({
      sendHook: {
        module: repoRelativePath("scenarios/config/lead-only-send-hook.ts"),
        export: "restrictBetaToLead",
      },
    });
    expect(guildInstallation(withHook).spec.hooks).toEqual({ send: "guild.send" });
  });

  it("holds back any Message to user unless originated from an approved step, matches compiled spec emits, and composes before team hooks", () => {
    const compiled = guildInstallation(testConfig()).spec;
    const emitToUser = Object.entries(compiled.protocols)
      .flatMap(([protocol, decl]) =>
        decl.steps.flatMap((step) =>
          step.then
            .filter((eff) => eff.kind === "emit-message" && eff.toRole === "user")
            .map(() => ({ protocol, step: step.name })),
        ),
      )
      .toSorted((a, b) => `${a.protocol}.${a.step}`.localeCompare(`${b.protocol}.${b.step}`));
    expect(emitToUser).toEqual(APPROVED_USER_MESSAGE_STEPS);

    const base = {
      case: { id: "c-000001", protocol: "conversation" },
      toRole: "user" as const,
      seat: { id: "s-000001", role: "user" as const, labels: {} },
      rendered: "# Headline\n\nUrgency: normal",
    };
    const denied = { _tag: "Deny", reason: BRIEF_ORIGIN_DENY_REASON } as const;
    const allowed = { _tag: "Allow" } as const;
    const approvedInput = {
      ...base,
      subject: {
        _tag: "Message" as const,
        messageKind: "ask-brief",
        origin: { _tag: "Step" as const, step: "brief-clear" },
      },
    };
    const directSeatInput = {
      ...base,
      subject: {
        _tag: "Message" as const,
        messageKind: "ask-brief",
        origin: { _tag: "Seat" as const, seat: "s-000002", role: "chief-of-staff" as const },
      },
    };

    expect(evaluateGuildSendPolicy(approvedInput)).toEqual(allowed);

    expect(
      evaluateGuildSendPolicy({
        ...approvedInput,
        case: { id: "c-000001", protocol: "outcome" },
      }),
    ).toEqual(denied);

    expect(
      evaluateGuildSendPolicy({
        ...base,
        subject: {
          _tag: "Message",
          messageKind: "ask-brief",
          origin: { _tag: "Step", step: "start" },
        },
      }),
    ).toEqual(denied);

    expect(evaluateGuildSendPolicy(directSeatInput)).toEqual(denied);

    expect(
      evaluateGuildSendPolicy({
        ...base,
        subject: { _tag: "Message", messageKind: "ask-brief" },
      }),
    ).toEqual(denied);

    expect(
      evaluateGuildSendPolicy({
        ...base,
        subject: {
          _tag: "Message",
          messageKind: "brief-returned",
          origin: { _tag: "Seat", seat: "s-000002", role: "chief-of-staff" },
        },
      }),
    ).toEqual(denied);

    expect(
      evaluateGuildSendPolicy({
        ...base,
        toRole: "chief-of-staff",
        seat: { id: "s-000002", role: "chief-of-staff", labels: {} },
        subject: {
          _tag: "Message",
          messageKind: "brief-returned",
          origin: { _tag: "Seat", seat: "s-000003", role: "reviewer" },
        },
      }),
    ).toEqual(allowed);

    expect(
      evaluateGuildSendPolicy({
        ...base,
        toRole: "lead",
        seat: { id: "s-000002", role: "lead", labels: {} },
        subject: {
          _tag: "Message",
          messageKind: "ask-brief",
          origin: { _tag: "Seat", seat: "s-000003", role: "chief-of-staff" },
        },
      }),
    ).toEqual(allowed);

    expect(
      evaluateGuildSendPolicy({
        ...base,
        subject: { _tag: "Draft", shape: "waiting-on-you-answer" },
      }),
    ).toEqual(allowed);

    let teamCalls = 0;
    const permissiveHook = () => {
      teamCalls += 1;
      return Effect.succeed(allowed);
    };
    const teamDeny = { _tag: "Deny", reason: "team policy" } as const;
    expect(Effect.runSync(composeGuildSendPolicy(directSeatInput, permissiveHook))).toEqual(denied);
    expect(teamCalls).toBe(0);
    expect(Effect.runSync(composeGuildSendPolicy(approvedInput))).toEqual(allowed);
    expect(
      Effect.runSync(composeGuildSendPolicy(approvedInput, () => Effect.succeed(teamDeny))),
    ).toEqual(teamDeny);
  });

  it("changes casesHash (not rosterHash) when outcome config projections change", () => {
    const base = testConfigInput();
    const p0 = base.projects[0];
    if (p0 === undefined) throw new Error("missing project");
    const a = guildInstallation(testConfig(base));
    const b = guildInstallation(
      testConfig({ ...base, projects: [{ ...p0, productionReady: false }] }),
    );
    const c = guildInstallation(
      testConfig({
        ...base,
        projects: [{ ...p0, overrides: { ...p0.overrides, maxReopenRounds: 1 } }],
      }),
    );
    expect(a.version.casesHash).not.toBe(b.version.casesHash);
    expect(a.version.casesHash).not.toBe(c.version.casesHash);
    expect(a.version.rosterHash).toBe(b.version.rosterHash);

    const outcome = c.spec.protocols["outcome"];
    expect(outcome?.bounds?.["design-reopens"]).toEqual(outcome?.bounds?.["reopens"]);
    expect(outcome?.bounds?.["design-reopens"]).toMatchObject({
      max: 2,
      byField: { field: "project", values: { [p0.id]: 1 } },
      onLimit: "lead",
    });
    const designReopened = outcome?.steps.find((s) => s.name === "design-reopened");
    const designLoopEsc = outcome?.steps.find((s) => s.name === "design-loop-escalation");
    const resultReopen = outcome?.steps.find((s) => s.name === "reopen");
    const resultLoopEsc = outcome?.steps.find((s) => s.name === "loop-escalation");
    expect(designReopened?.bound).toEqual({ ref: "design-reopens" });
    expect(designLoopEsc?.needs).toContainEqual({ kind: "bound-reached", step: "design-reopened" });
    expect(resultReopen?.bound).toEqual({ ref: "reopens" });
    expect(resultLoopEsc?.needs).toContainEqual({ kind: "bound-reached", step: "reopen" });
  });

  it("derives head fields from protocol declarations and refuses missing judgment heads", () => {
    expect(GUILD_PROTOCOL_HEAD_FIELDS).toEqual({
      outcome: { field: "head", required: false },
      reading: { field: "head", required: false },
      "result-size": { field: "input", required: true },
      seen: { field: "input", required: true },
    });
    expect(caseHead({ id: "c-5", protocol: "result-size", data: { input: "abc123" } })).toBe(
      "abc123",
    );
    expect(caseHead({ id: "c-6", protocol: "seen", data: { input: "def456" } })).toBe("def456");
    expect(caseHead({ id: "c-2", protocol: "reading", data: { head: "abc123" } })).toBe("abc123");
    expect(caseHead({ id: "c-2", protocol: "reading", data: {} })).toBeUndefined();
    expect(caseHead({ id: "c-1", protocol: "outcome", data: {} })).toBeUndefined();
    expect(caseHead({ id: "c-3", protocol: "proof", data: {} })).toBeUndefined();
    expect(caseHead({ id: "c-4", protocol: "design-size", data: { input: [] } })).toBeUndefined();

    let caught: unknown;
    try {
      caseHead({ id: "c-5", protocol: "result-size", data: {} });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MissingCaseHeadError);
    if (caught instanceof MissingCaseHeadError) {
      expect(caught.code).toBe("MISSING_CASE_HEAD");
      expect(caught.field).toBe("input");
    }
    expect(() => caseHead({ id: "c-5", protocol: "result-size", data: { input: "" } })).toThrow(
      MissingCaseHeadError,
    );
  });
});
