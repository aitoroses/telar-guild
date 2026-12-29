import { createHash } from "node:crypto";
import * as Effect from "effect/Effect";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  admitGuildConfig,
  providerId,
  repoRelativePath,
  testConfig,
  testConfigInput,
} from "../../config/index.ts";
import * as Result from "effect/Result";
import type { GuildRole } from "../../primitives/index.ts";
import { guildWorld } from "../../world/index.ts";
import * as protocolsSurface from "../index.ts";
import {
  APPROVED_USER_MESSAGE_STEPS,
  BRIEF_ORIGIN_DENY_REASON,
  GUILD_CLASSES,
  GUILD_PROTOCOL_HEAD_FIELDS,
  GUILD_ROLES,
  MissingCaseHeadError,
  caseHead,
  composeGuildSendPolicy,
  defineReservedClass,
  evaluateGuildSendPolicy,
  guildInstallation,
  type DecisionRoutes,
} from "../index.ts";

import { RETIRED_WORDS, splitParts, twoAreaInput } from "./guild-spec-fixtures.ts";

describe("guildInstallation, roles, classes, and field tables", () => {
  it("projects area-scoped exchanges bounds into cases and keeps cases/roster parts strictly separated", () => {
    const baseInput = twoAreaInput(2);
    const baseSpec = guildInstallation(testConfig(baseInput));
    const baseParts = splitParts(baseSpec);
    expect(baseSpec.protocols["conversation"]?.bounds?.["exchanges"]).toEqual({
      max: 50,
      byField: { field: "area", values: { alpha: 2, beta: 50 } },
      onLimit: "chief-of-staff",
    });

    const modelEdited = splitParts(
      guildInstallation(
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
      ),
    );
    expect(modelEdited.cases).toEqual(baseParts.cases);
    expect(modelEdited.roster).not.toEqual(baseParts.roster);

    const boundEdited = splitParts(guildInstallation(testConfig(twoAreaInput(4))));
    expect(boundEdited.cases).not.toEqual(baseParts.cases);
    expect(boundEdited.roster).toEqual(baseParts.roster);
  });

  it("derives openData, data, and engineManagedFields from one table with zero drift", () => {
    const { protocols, schemas } = guildInstallation(testConfig());
    for (const [name, expectedEngineCount] of [
      ["conversation", 5],
      ["escalation", 6],
    ] as const) {
      const proto = protocols[name];
      const data = schemas[`${name}-data`];
      const openData = schemas[`${name}-open-data`];
      expect([data?.kind, openData?.kind]).toEqual(["struct", "struct"]);
      if (data?.kind === "struct" && openData?.kind === "struct") {
        const callerFields = Object.keys(openData.fields);
        const engineFields = Object.keys(proto?.engineManagedFields ?? {});
        expect(engineFields).toHaveLength(expectedEngineCount);
        expect(callerFields.filter((field) => engineFields.includes(field))).toEqual([]);
        expect([...callerFields, ...engineFields].toSorted()).toEqual(
          Object.keys(data.fields).toSorted(),
        );
        expect(callerFields.includes("project")).toBe(name === "escalation");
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

    expectTypeOf<DecisionRoutes["DecideSpend"]["cls"]["name"]>().toEqualTypeOf<"money">();
    expectTypeOf<DecisionRoutes["DecideCredential"]["ask"]>().toEqualTypeOf<"AskCredential">();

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
      expect(GUILD_CLASSES[reserved].delegatedWithEvidence).toEqual([
        {
          role: "chief-of-staff",
          forRole: "user",
          field: "decisions/*/evidence",
          kinds: ["user-message"],
        },
      ]);
    }
    expect(GUILD_CLASSES["decide-as-user"].delegatedWhenAway).toBeUndefined();
    expect(GUILD_CLASSES["decide-as-user"].authorizedRoles).toEqual(["chief-of-staff", "user"]);
    expect(Object.keys(GUILD_ROLES).toSorted()).toEqual([
      "architect",
      "area",
      "area-architect",
      "builder",
      "chief-of-staff",
      "gardener",
      "lead",
      "retro",
      "reviewer",
      "topic",
      "user",
      "verifier",
    ]);

    const spec = guildInstallation(testConfig());
    const tokens = [
      spec.name,
      ...Object.keys(spec.roles),
      ...Object.keys(spec.classes),
      ...Object.keys(spec.schemas),
      ...Object.keys(spec.messages),
      ...Object.values(spec.messages).map((m) => m.template),
      ...Object.keys(spec.protocols),
      ...Object.values(spec.protocols).flatMap((p) => [...p.states, ...p.steps.map((s) => s.name)]),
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
    const spec = guildInstallation(testConfig());
    const schemas = spec.schemas;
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
    const collectNeeds = (needs: protocolsSurface.ProtocolDecl["steps"][number]["needs"]): void => {
      for (const n of needs) {
        if (n.kind === "answer") shapes.add(n.shape);
        else if (n.kind === "any") collectNeeds(n.of);
      }
    };
    for (const proto of Object.values(spec.protocols)) {
      for (const step of proto.steps) collectNeeds(step.needs);
    }
    expect(shapes.has("clarity-answer")).toBe(true);
    for (const shape of shapes) {
      const root = schemas[shape];
      expect(root, shape).toBeDefined();
      if (root !== undefined) walk(root, shape);
    }
    expect(missing).toEqual([]);

    const conv = spec.protocols["conversation"];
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
    expect(Object.keys(spec.checks).filter((k) => k.endsWith(".rung"))).toEqual([]);
    expect(Object.keys(schemas).filter((k) => k.endsWith("-rung-args"))).toEqual([]);
    expect(Object.hasOwn(schemas, "ack")).toBe(false);
    expect(spec.messages["ask-brief"]?.template).toBe("{{brief}}");
    expect(spec.messages["ask-brief"]?.ack).toEqual({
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
    expect(spec.messages["brief-returned"]?.ack).toEqual({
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
    const missedAck = spec.protocols["missed-ack"];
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
    expect(guildInstallation(testConfig()).hooks).toEqual({ send: "guild.send" });
    const withHook = testConfig({
      sendHook: {
        module: repoRelativePath("scenarios/config/lead-only-send-hook.ts"),
        export: "restrictBetaToLead",
      },
    });
    expect(guildInstallation(withHook).hooks).toEqual({ send: "guild.send" });
  });

  it("keeps stall recovery with operating roles even when Telar tries a fallback", () => {
    const subject = { _tag: "Message", messageKind: "stuck-notice" } as const;
    const verdict = (role: GuildRole, recipient: GuildRole = role) =>
      evaluateGuildSendPolicy({
        case: { id: "c-000001", protocol: "area" },
        subject,
        rendered: "Ended idle without acting",
        toRole: role,
        seat: { id: "s-000001", role: recipient, labels: {} },
      })["_tag"];
    expect(verdict("chief-of-staff")).toBe("Allow");
    expect(verdict("area")).toBe("Allow");
    for (const role of ["retro", "gardener"] as const) {
      expect(verdict(role)).toBe("Deny");
      expect(verdict(role, "area")).toBe("Deny");
      expect(verdict("area", role)).toBe("Deny");
    }
  });

  it("holds back any ask-brief or Message to user unless originated from an approved step, matches compiled spec emits, and composes before team hooks", () => {
    const compiled = guildInstallation(testConfig());
    const emitToUser = Object.entries(compiled.protocols).flatMap(([protocol, decl]) =>
      decl.steps.flatMap((step) =>
        step.then
          .filter((eff) => eff.kind === "emit-message" && eff.toRole === "user")
          .map(() => ({ protocol, step: step.name })),
      ),
    );
    expect(emitToUser).toEqual([]);
    const emitAskBrief = Object.entries(compiled.protocols)
      .flatMap(([protocol, decl]) =>
        decl.steps.flatMap((step) =>
          step.then
            .filter(
              (eff) =>
                eff.kind === "emit-message" &&
                eff.messageKind === "ask-brief" &&
                eff.toRole === "chief-of-staff",
            )
            .map(() => ({ protocol, step: step.name })),
        ),
      )
      .toSorted((a, b) => `${a.protocol}.${a.step}`.localeCompare(`${b.protocol}.${b.step}`));
    expect(emitAskBrief).toEqual(APPROVED_USER_MESSAGE_STEPS);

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
        case: { id: "c-000001", protocol: "escalation" },
      }),
    ).toEqual(allowed);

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
    const automatic = {
      ...base,
      case: { id: "c-000001", protocol: "area" },
      toRole: "chief-of-staff",
      seat: { id: "s-000002", role: "chief-of-staff", labels: {} },
      subject: {
        _tag: "Message",
        messageKind: "investigation-due",
        origin: { _tag: "Seat", seat: "s-000003", role: "investigation-notifier" },
      },
    } as const;
    expect(evaluateGuildSendPolicy(automatic)).toEqual(allowed);
    expect(evaluateGuildSendPolicy({ ...automatic, toRole: "user" })["_tag"]).toBe("Deny");
    expect(
      evaluateGuildSendPolicy({
        ...automatic,
        subject: { ...automatic.subject, messageKind: "word" },
      })["_tag"],
    ).toBe("Deny");
    expect(
      evaluateGuildSendPolicy({
        ...automatic,
        subject: { ...automatic.subject, origin: { ...automatic.subject.origin, role: "builder" } },
      })["_tag"],
    ).toBe("Deny");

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

  it("changes cases part (not roster part) when outcome config projections change", () => {
    const base = testConfigInput();
    const p0 = base.projects[0];
    if (p0 === undefined) throw new Error("missing project");
    const a = splitParts(guildInstallation(testConfig(base)));
    const b = splitParts(
      guildInstallation(testConfig({ ...base, projects: [{ ...p0, productionReady: false }] })),
    );
    const cSpec = guildInstallation(
      testConfig({
        ...base,
        projects: [{ ...p0, overrides: { ...p0.overrides, maxReopenRounds: 2 } }],
      }),
    );
    const c = splitParts(cSpec);
    expect(a.cases).not.toEqual(b.cases);
    expect(a.cases).not.toEqual(c.cases);
    expect(a.roster).toEqual(c.roster);
    expect(b.roster.grants["telar.std"]?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      },
    ]);

    const outcome = cSpec.protocols["outcome"];
    expect(outcome?.bounds?.["design-reopens"]).toEqual(outcome?.bounds?.["reopens"]);
    expect(outcome?.bounds?.["design-reopens"]).toMatchObject({
      max: 1,
      byField: { field: "project", values: { [p0.id]: 2 } },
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
      reading: { field: "head", required: true },
      seen: { field: "input", required: true },
    });
    expect(caseHead({ id: "c-6", protocol: "seen", data: { input: "def456" } })).toBe("def456");
    expect(caseHead({ id: "c-2", protocol: "reading", data: { head: "abc123" } })).toBe("abc123");
    expect(() => caseHead({ id: "c-2", protocol: "reading", data: {} })).toThrow(
      MissingCaseHeadError,
    );
    expect(caseHead({ id: "c-1", protocol: "outcome", data: {} })).toBeUndefined();
    expect(caseHead({ id: "c-3", protocol: "proof", data: {} })).toBeUndefined();
    expect(caseHead({ id: "c-4", protocol: "design-size", data: { input: [] } })).toBeUndefined();

    let caught: unknown;
    try {
      caseHead({ id: "c-6", protocol: "seen", data: {} });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(MissingCaseHeadError);
    if (caught instanceof MissingCaseHeadError) {
      expect(caught.code).toBe("MISSING_CASE_HEAD");
      expect(caught.field).toBe("input");
    }
    expect(() => caseHead({ id: "c-6", protocol: "seen", data: { input: "" } })).toThrow(
      MissingCaseHeadError,
    );
  });

  it("keeps recurring role guidance short and leaves the procedure available on demand", () => {
    const { roles } = guildInstallation(testConfig({}));
    for (const role of Object.keys(GUILD_ROLES)) {
      if (role === "user") continue;
      const [summary, procedure] = (roles[role]?.guide ?? "").split("\n\n");
      expect(summary?.trim(), role).toBeTruthy();
      expect(
        summary?.length,
        role + " repeats every turn. Move detail to the procedure.",
      ).toBeLessThanOrEqual(800);
      expect(procedure?.trim(), role).toBeTruthy();
    }
  });

  it("gives each investigator its purpose and the chief both routing cues", () => {
    const { roles } = guildInstallation(testConfig({ retro: true, garden: true }));
    for (const [name, purpose] of [
      ["retro", "Retro improves the decisions agents make."],
      ["gardener", "Garden reduces the decisions agents need to make."],
    ] as const) {
      const summary = roles[name]?.guide?.split("\n\n")[0] ?? "";
      expect(summary).toContain(purpose);
      expect(summary.length).toBeLessThanOrEqual(800);
      expect(roles["chief-of-staff"]?.guide).toContain(purpose);
    }
  });

  it("prompts the chief to check the measured revision before opening a source challenge", () => {
    const spec = guildInstallation(testConfig({ garden: true }));
    const chief = spec.roles["chief-of-staff"]?.guide ?? "";
    expect(chief.split("\n\n")[0]).toContain("OpenSourceChallenge before modeling gains");
    expect(chief).toContain("Let Garden diagnose first");
    expect(chief).toContain("After its report, test competing explanations");
    expect(chief).toContain("Verify decisive claims");
    const retro = guildInstallation(testConfig({ retro: true }));
    expect(retro.roles["chief-of-staff"]?.guide).not.toContain("Let Garden diagnose");
    expect(retro.roles["chief-of-staff"]?.guide).not.toContain("OpenSourceChallenge");
    expect(retro.roles["chief-of-staff"]?.guide).toContain("OpenTurnRetro");
    expect(chief).not.toContain("OpenTurnRetro");
    const open = spec.protocols["area"]?.steps.find((s) => s.name === "open-sourcechallenge");
    const recent = spec.protocols["area"]?.steps.find((s) => s.name === "open-challenge");
    expect(recent?.guide?.slice(0, 120)).toContain("OpenSourceChallenge");
    expect(spec.schemas["area-answer"]).toHaveProperty(
      "variants.OpenChallenge.fields.prompt.schema.description",
      expect.stringContaining("latest closed outcome"),
    );
    const cue = open?.guide?.slice(0, 120);
    expect(cue).toContain("reachable");
    expect(cue).toContain("measured");
    expect(cue).toContain("file policy");
    expect(cue).toContain("Open scope with catalog? Send files=[]");
    expect(cue).toContain("Summarize Markdown rules");
    expect(open?.guide).toContain("code or a contract test");
    expect(spec.schemas["area-answer"]).toHaveProperty(
      "variants.OpenSourceChallenge.fields.prompt.schema.description",
      expect.stringContaining("verified constraints"),
    );
    expect(open?.guide).toContain("observations from comparable cases");
    expect(spec.schemas["area-answer"]).toHaveProperty(
      "variants.OpenSourceChallenge.fields.prompt.schema.description",
      expect.stringContaining("where the input comes from"),
    );
    expect(spec.schemas["area-answer"]).toHaveProperty(
      "variants.OpenSourceChallenge.fields.prompt.schema.description",
      expect.stringContaining("Markdown"),
    );
    expect(spec.schemas["area-answer"]).toHaveProperty(
      "variants.OpenSourceChallenge.fields.source.schema.fields.revision.schema.description",
      expect.stringContaining("own measurements"),
    );
  });

  it("puts the feasibility check on the steps that can authorize an improvement", () => {
    const { protocols, schemas } = guildInstallation(
      testConfig({ retro: true, garden: true, improvements: { approval: "tiered" } }),
    );
    for (const kind of ["garden", "retro", "improvement"]) {
      const expected = kind === "improvement" ? ["accept"] : ["accept-1", "accepthygiene-1"];
      const steps = protocols[kind]?.steps ?? [];
      for (const name of expected) {
        const cue = steps.find((s) => s.name === name)?.guide?.slice(0, 120);
        expect(cue, kind + "/" + name).toContain("contract");
        expect(cue).toContain("Decline");
        expect(cue).toContain("necessary");
        expect(cue).toContain("feasible");
      }
    }
    for (const [schema, tag] of [
      ["improvement-triage", "Accept"],
      ["improvement-triage", "AcceptHygiene"],
      ["improvement-revisit", "Accept"],
      ["improvement-recovery", "RetryDelivery"],
    ] as const) {
      expect(schemas[schema]).toHaveProperty(
        `variants.${tag}.fields.reason.schema.description`,
        expect.stringContaining("how to obtain"),
      );
    }
  });

  it("keeps the recovery instructions in the short guide on resumed turns", () => {
    const config = testConfig({ retro: true, garden: true });
    const world = guildWorld(config, {
      seating: { roles: { retro: { manual: false, runner: "guild/runner/investigation/1" } } },
    });
    const { roles } = guildInstallation(config, { world });
    const subtotal = "telar cases --under ROOT --all --flat --limit 0 --fields case,cost --json";
    const guide = roles["chief-of-staff"]?.guide;
    expect(guide).toContain("At triage and before spending, pair telar case");
    expect(guide).toContain("telar query --all investigation-cost RUN --json");
    expect(guide).toContain("Require one matching instance and run with no skips.");
    expect(guide).toContain("Otherwise keep the local view.");
    for (const [name, cue] of [
      ["area", "stuck-notice"],
      ["chief-of-staff", subtotal],
      ["architect", "telar query project-designs"],
      ["architect", "Resolve in-scope builder questions directly"],
      ["lead", subtotal],
      ["chief-of-staff", "Label totals by case ID."],
      ["lead", "Label totals by case ID."],
      ["chief-of-staff", "improvements-due"],
      ["chief-of-staff", "investigation-cost"],
      ["chief-of-staff", "telar case"],
      ["chief-of-staff", "contract limits and gains before design"],
      ["chief-of-staff", "OpenSourceChallenge"],
      ["chief-of-staff", "before modeling gains"],
      ["chief-of-staff", "one parallel batch"],
      ["chief-of-staff", "telar show, telar query objectives, telar status --all"],
      ["chief-of-staff", "telar query improvements-due"],
      ["chief-of-staff", "Pair telar case and investigation-cost (--all if sole instance)"],
      ["chief-of-staff", "Yield after handoff if clear"],
      ["chief-of-staff", "Recheck affected cases"],
      ["lead", "Go needs full terms, design and reasons (telar case ID --data)"],
      ["lead", "Before Go, verify the assigned seat can use special inputs"],
      ["lead", "Refresh delivery-budget before Go and each round"],
      ["lead", "Go covers design and lead costs"],
      ["lead", "Report delivery subtotals. The chief totals investigations."],
      ["lead", "check each required step"],
      ["lead", "Architect Reopen requires full recheck"],
      ["lead", "Reprove in building"],
      ["builder", "required inputs"],
      ["builder", "map each required step"],
      ["builder", "each required negative control"],
      ["builder", "each part of priorFindings"],
      ["builder", "cite the assertion that would fail"],
      ["builder", "keep the stimulus fixed and assertions intact"],
      ["builder", "search tests for the error"],
      ["builder", "Prove the case unreachable"],
      ["builder", "Ask before Built"],
      ["builder", "each requested row"],
      ["builder", "each attempt separately"],
      ["builder", "invalid runs"],
      ["builder", "run limit"],
      ["builder", "compare complete outputs"],
      ["builder", "through closure"],
      ["verifier", "required output"],
    ] as const) {
      const summary = roles[name]?.guide?.split("\n\n")[0] ?? "";
      expect(summary).toContain(cue);
      expect(summary.length).toBeLessThanOrEqual(800);
    }
  });

  it("keeps the default config spec cases hash stable with no observers", () => {
    const canon = (value: unknown): string => {
      if (Array.isArray(value)) return `[${value.map(canon).join(",")}]`;
      if (value !== null && typeof value === "object") {
        const entries = Object.entries(value)
          .filter(([, v]) => v !== undefined)
          .toSorted(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => `${JSON.stringify(k)}:${canon(v)}`);
        return `{${entries.join(",")}}`;
      }
      return JSON.stringify(value);
    };
    const admitted = admitGuildConfig({
      format: "telar-guild.config/1",
      seating: {},
      accounts: [],
      areas: [],
      projects: [],
    });
    expect(Result.isSuccess(admitted)).toBe(true);
    if (Result.isFailure(admitted)) return;
    const spec = guildInstallation(admitted.success);
    const { cases, roster } = splitParts(spec);
    const casesHash = createHash("sha256").update(canon(cases)).digest("hex");
    expect(casesHash).toBe("a7dd87dae3cb00e3cf2ef35e7b19dcf10d83d56e1782f74183ae94bc61ad1544");
    expect(spec.checks["ci.green"]?.observe).toBeUndefined();
    expect(spec.checks["ci.green"]?.guide).toBeUndefined();
    expect(spec.checks["release.published"]?.observe).toBeUndefined();
    expect(spec.checks["release.published"]?.guide).toBeUndefined();
    expect(spec.checks["production.seen"]?.observe).toBeUndefined();
    expect(spec.checks["health.no-regression"]?.observe).toBeUndefined();
    expect(roster.grants["telar.std"]?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      },
    ]);
    expect(roster.grants["telar.std"]?.process).toEqual([]);
  });
});
