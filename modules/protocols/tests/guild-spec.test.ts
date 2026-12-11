import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as Effect from "effect/Effect";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  admitGuildConfig,
  areaId,
  kindId,
  projectId,
  providerId,
  repoId,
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
  delegationTargetEvaluator,
  evaluateGuildSendPolicy,
  guildInstallation,
  type DecisionRoutes,
  type TelarSpecV1,
} from "../index.ts";

function splitParts(spec: TelarSpecV1) {
  const { roster, rules, ...casesPart } = spec;
  return { cases: casesPart, roster, rules };
}

const resultKindIs = (kind: string) => ({
  kind: "check",
  check: "guild.compare-string",
  args: { left: { $field: "resultKind" }, op: { $literal: "eq" }, right: { $literal: kind } },
});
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

function configWithRemote(
  remote: string,
  ci:
    | { readonly _tag: "Checks"; readonly requiredChecks: readonly [string, ...string[]] }
    | { readonly _tag: "NotApplicable"; readonly reason: string },
) {
  const base = testConfigInput();
  const baseRepo = base.projects[0]?.repos[0];
  if (baseRepo === undefined) throw new Error("missing fixture repo");
  return {
    ...base,
    projects: [
      {
        id: projectId("remote-check"),
        area: areaId("core"),
        kinds: [kindId("service")],
        doneWhen: "Remote classification verified",
        productionReady: false,
        repos: [
          {
            ...baseRepo,
            id: repoId("app"),
            remote,
            ci,
            productionCheck: { _tag: "NotProductionReady" as const, reason: "test" },
          },
        ],
      },
    ],
  };
}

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
    }
    expect(GUILD_CLASSES["decide-as-user"].delegatedWhenAway).toEqual([
      { role: "chief-of-staff", forRole: "user" },
    ]);
    expect(Object.keys(GUILD_ROLES).toSorted()).toEqual([
      "architect",
      "area",
      "area-architect",
      "builder",
      "chief-of-staff",
      "lead",
      "maintainer",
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

  it("holds back any Message to user unless originated from an approved step, matches compiled spec emits, and composes before team hooks", () => {
    const compiled = guildInstallation(testConfig());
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
    expect(casesHash).toBe("911e313ec54349796d2f53a12203cc555568fb1c89749b867ac322197eae9b14");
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

  it("emits std observers and derived roster grants from team config, excluding NotApplicable CI repos", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const epAndNaCfg = testConfig({
      projects: [
        {
          id: projectId("web"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Web checks pass",
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("api"),
              remote: "git@github.com:acme/api.git",
              ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
              productionCheck: {
                _tag: "Endpoint",
                url: "https://api.acme.example/healthz",
                expectStatus: 200,
                versionField: "sha",
              },
              measureCommand: ["just", "measure", "--json"],
            },
            {
              ...baseRepo,
              id: repoId("batch"),
              remote: "git@github.com:acme/batch.git",
              ci: { _tag: "NotApplicable", reason: "manual batch scripts" },
              productionCheck: { _tag: "NotProductionReady", reason: "batch only" },
            },
          ],
        },
      ],
    });
    const epSpec = guildInstallation(epAndNaCfg);
    expect(epSpec.checks["ci.green"]?.observe).toEqual({
      observer: "telar.std/observe/github-checks/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        after: { $check: "after" },
        at: { $check: "at" },
        failOnMergeConflict: true,
        byRepo: {
          api: { owner: "acme", name: "api", base: "main", required: ["build", "test"] },
        },
      },
    });
    expect(epSpec.checks["ci.green"]?.guide).toContain("CI checks");
    const defaultAdmitted = admitGuildConfig({
      format: "telar-guild.config/1",
      seating: {},
      accounts: [],
      areas: [],
      projects: [],
    });
    expect(Result.isSuccess(defaultAdmitted)).toBe(true);
    if (Result.isSuccess(defaultAdmitted)) {
      const defaultOutcome = guildInstallation(defaultAdmitted.success).protocols["outcome"];
      expect(epSpec.protocols["outcome"]?.states).toEqual(defaultOutcome?.states);
      const epSteps = epSpec.protocols["outcome"]?.steps.map((s) => s.name) ?? [];
      const defaultSteps = defaultOutcome?.steps.map((s) => s.name) ?? [];
      expect(epSteps).toContain("auto-close-released");
      expect(defaultSteps).not.toContain("auto-close-released");
      expect(epSteps.filter((n) => n !== "auto-close-released")).toEqual(defaultSteps);
    }
    const mergeStep = epSpec.protocols["outcome"]?.steps.find((s) => s.name === "merge");
    expect(mergeStep?.needs).toContainEqual({
      kind: "any",
      of: [
        {
          kind: "check",
          check: "ci.green",
          args: {
            repo: { $field: "repo" },
            head: { $field: "head" },
            after: { $field: "ciAfter" },
            at: { $literal: "head" },
          },
        },
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "repo" },
            op: { $literal: "eq" },
            right: { $literal: "batch" },
          },
        },
      ],
    });
    expect(epSpec.checks["production.seen"]?.observe).toEqual({
      observer: "telar.std/observe/http-status/1",
      params: {
        project: { $check: "project" },
        head: { $check: "head" },
        byProject: {
          web: {
            url: "https://api.acme.example/healthz",
            expectStatus: 200,
            versionField: "sha",
          },
        },
      },
    });
    expect(epSpec.checks["health.no-regression"]?.observe).toEqual({
      observer: "telar.std/observe/command/1",
      params: {
        repo: { $check: "repo" },
        byRepo: {
          api: { executable: "just", args: ["measure", "--json"] },
        },
      },
    });
    expect(epSpec.roster.grants["telar.std"]?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      },
      {
        scheme: "https",
        authority: "api.acme.example",
        methods: ["GET"],
        pathPrefixes: ["/healthz"],
      },
    ]);
    expect(epSpec.roster.grants["telar.std"]?.process).toEqual([
      { executable: "just", args: ["measure", "--json"] },
    ]);

    const logCfg = testConfig({
      projects: [
        {
          id: projectId("worker"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Worker logs clean",
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("worker-repo"),
              remote: "https://github.com/acme/worker.git",
              ci: { _tag: "Checks", requiredChecks: ["ci"] },
              productionCheck: {
                _tag: "LogQuery",
                source: "loki",
                query: "level=error",
                command: ["loki-check", "--query", "level=error"],
              },
            },
          ],
        },
      ],
    });
    const logSpec = guildInstallation(logCfg);
    expect(logSpec.checks["production.seen"]?.observe).toEqual({
      observer: "telar.std/observe/command/1",
      params: {
        project: { $check: "project" },
        byProject: {
          worker: { executable: "loki-check", args: ["--query", "level=error"] },
        },
      },
    });
    expect(logSpec.roster.grants["telar.std"]?.process).toEqual([
      { executable: "loki-check", args: ["--query", "level=error"] },
    ]);

    const judgmentCfg = testConfig({
      projects: [
        {
          id: projectId("judged"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Seen by judgment",
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("judged-repo"),
              productionCheck: { _tag: "AgentJudgment", instructions: "inspect prod" },
            },
          ],
        },
      ],
    });
    const judgmentSpec = guildInstallation(judgmentCfg);
    expect(judgmentSpec.checks["production.seen"]?.observe).toBeUndefined();
  });

  it("wires github.merged via github-pull/1, guides Merge, gates released on merge-requested, and drops PUT from the GitHub API grant", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const cfg = testConfig({
      projects: [
        {
          id: projectId("mix"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Mix checks pass",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("api"),
              remote: "git@github.com:acme/api.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("batch"),
              remote: "git@github.com:acme/batch.git",
              ci: { _tag: "NotApplicable", reason: "no ci" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("local-tool"),
              remote: "/local/path/local-tool",
              ci: { _tag: "NotApplicable", reason: "local repo" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    const spec = guildInstallation(cfg);
    expect(spec.checks["github.merged"]?.observe).toEqual({
      observer: "telar.std/observe/github-pull/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        byRepo: {
          api: { owner: "acme", name: "api", base: "main" },
          batch: { owner: "acme", name: "batch", base: "main" },
        },
      },
    });
    const outcome = spec.protocols["outcome"];
    expect(outcome?.states).toContain("merge-requested");
    const mergeStep = outcome?.steps.find((s) => s.name === "merge");
    expect(mergeStep?.from).toBe("merging");
    expect(mergeStep?.to).toBe("merge-requested");
    const mergeCmd =
      "gh pr merge <pr> --repo <repo> --squash --delete-branch --match-head-commit <head>";
    expect(mergeStep?.guide).toContain(mergeCmd);
    expect(mergeStep?.guide).toContain("non-GitHub");
    expect(mergeStep?.guide).toContain("github.merged");
    expect(spec.roles["lead"]?.guide).toContain("telar case <id>");
    expect(spec.roles["lead"]?.guide).not.toContain(".cases");
    expect(spec.roles["lead"]?.guide).toContain(mergeCmd);
    expect(spec.roles["lead"]?.guide).toContain("non-GitHub");
    expect(spec.roles["lead"]?.guide).toContain("github.merged");
    const mergedStep = outcome?.steps.find((s) => s.name === "merged");
    expect(mergedStep?.from).toBe("merge-requested");
    expect(mergedStep?.to).toBe("main-checking");
    const mainGreenStep = outcome?.steps.find((s) => s.name === "main-green");
    expect(mainGreenStep?.from).toBe("main-checking");
    expect(mainGreenStep?.to).toBe("release-waiting");
    const [mainGreenNeed] = mainGreenStep?.needs ?? [];
    expect(mainGreenNeed?.kind).toBe("any");
    if (mainGreenNeed?.kind === "any") {
      expect(mainGreenNeed.of).toContainEqual({
        kind: "check",
        check: "ci.green",
        args: {
          repo: { $field: "repo" },
          head: { $field: "head" },
          after: { $field: "ciAfter" },
          at: { $literal: "merge-commit" },
        },
      });
    }
    const releasedStep = outcome?.steps.find((s) => s.name === "released");
    expect(releasedStep?.from).toBe("release-waiting");
    expect(releasedStep?.to).toBe("released");
    expect(spec.checks["release.published"]?.observe?.observer).toBe(
      "guild/observe/github-release-contains/1",
    );
    expect(mergedStep?.needs).toEqual([
      {
        kind: "any",
        of: [
          {
            kind: "check",
            check: "github.merged",
            args: { repo: { $field: "repo" }, head: { $field: "head" } },
          },
          {
            kind: "check",
            check: "guild.compare-string",
            args: {
              left: { $field: "repo" },
              op: { $literal: "eq" },
              right: { $literal: "local-tool" },
            },
          },
        ],
      },
    ]);
    const escStep = outcome?.steps.find((s) => s.name === "escalate-merge-requested");
    expect(escStep?.from).toBe("merge-requested");
    expect(escStep?.to).toBe("merge-requested");
    const leadSchema = spec.schemas["outcome-lead-answer"];
    expect(leadSchema?.kind).toBe("union");
    if (leadSchema?.kind === "union") {
      expect(leadSchema.variants["Merge"]?.guide).toContain(mergeCmd);
      expect(leadSchema.variants["Merge"]?.guide).toContain("non-GitHub");
      expect(leadSchema.variants["Merge"]?.guide).toContain("github.merged");
    }
    expect(spec.roster.grants["telar.std"]?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      },
    ]);
  });

  it("classifies repos for github.merged, ci.green, and mergeNotApplicableRepos strictly by github.com host", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const cfg = testConfig({
      projects: [
        {
          id: projectId("hosts"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Host classification holds",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("gh-scp"),
              remote: "git@github.com:acme/scp-app.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("gh-https"),
              remote: "https://github.com/acme/https-app.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("gh-ssh"),
              remote: "ssh://git@github.com/acme/ssh-app.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("gl-https"),
              remote: "https://gitlab.com/acme/app.git",
              ci: { _tag: "NotApplicable", reason: "gitlab" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("gl-scp"),
              remote: "git@gitlab.com:acme/app.git",
              ci: { _tag: "NotApplicable", reason: "gitlab" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("self-hosted"),
              remote: "https://git.example.com/acme/app.git",
              ci: { _tag: "NotApplicable", reason: "self-hosted" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    const spec = guildInstallation(cfg);
    expect(spec.checks["github.merged"]?.observe).toEqual({
      observer: "telar.std/observe/github-pull/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        byRepo: {
          "gh-scp": { owner: "acme", name: "scp-app", base: "main" },
          "gh-https": { owner: "acme", name: "https-app", base: "main" },
          "gh-ssh": { owner: "acme", name: "ssh-app", base: "main" },
        },
      },
    });
    expect(spec.checks["ci.green"]?.observe).toEqual({
      observer: "telar.std/observe/github-checks/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        after: { $check: "after" },
        at: { $check: "at" },
        failOnMergeConflict: true,
        byRepo: {
          "gh-scp": { owner: "acme", name: "scp-app", base: "main", required: ["build"] },
          "gh-https": { owner: "acme", name: "https-app", base: "main", required: ["build"] },
          "gh-ssh": { owner: "acme", name: "ssh-app", base: "main", required: ["build"] },
        },
      },
    });
    const mergedStep = spec.protocols["outcome"]?.steps.find((s) => s.name === "merged");
    expect(mergedStep?.needs).toEqual([
      {
        kind: "any",
        of: [
          {
            kind: "check",
            check: "github.merged",
            args: { repo: { $field: "repo" }, head: { $field: "head" } },
          },
          {
            kind: "check",
            check: "guild.compare-string",
            args: {
              left: { $field: "repo" },
              op: { $literal: "eq" },
              right: { $literal: "gl-https" },
            },
          },
          {
            kind: "check",
            check: "guild.compare-string",
            args: {
              left: { $field: "repo" },
              op: { $literal: "eq" },
              right: { $literal: "gl-scp" },
            },
          },
          {
            kind: "check",
            check: "guild.compare-string",
            args: {
              left: { $field: "repo" },
              op: { $literal: "eq" },
              right: { $literal: "self-hosted" },
            },
          },
        ],
      },
    ]);
  });

  describe("GitHub remote classification and admission table", () => {
    type RemoteExpectation =
      | { readonly kind: "github"; readonly owner: string; readonly name: string }
      | { readonly kind: "refused" }
      | { readonly kind: "non-github" };

    const REMOTE_TABLE: readonly (readonly [string, RemoteExpectation])[] = [
      ["https://github.com/acme/app/", { kind: "github", owner: "acme", name: "app" }],
      ["https://github.com/acme/app.git/", { kind: "github", owner: "acme", name: "app" }],
      ["http://github.com/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["git://github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["https://www.github.com/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["git@www.github.com:acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["https://github.com/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["https://github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["git@github.com:acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["ssh://git@github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["ssh://git@github.com:22/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["git+ssh://git@github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["ssh+git://git@github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["git@GitHub.com:acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["https://user:tok@github.com/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["https://github.com/acme", { kind: "refused" }],
      ["git@github.com:acme/.git", { kind: "refused" }],
      ["https://gitlab.com/acme/app.git", { kind: "non-github" }],
      ["git@gitlab.com:acme/app.git", { kind: "non-github" }],
      ["https://git.example.com/acme/app.git", { kind: "non-github" }],
      ["https://github.com.example.com/acme/app.git", { kind: "non-github" }],
      ["https://github.com@example.com/acme/app.git", { kind: "non-github" }],
      ["/local/path/app", { kind: "non-github" }],
    ];

    it.each(REMOTE_TABLE)("%s", (remote, expected) => {
      const noCi = admitGuildConfig(
        configWithRemote(remote, { _tag: "NotApplicable", reason: "none" }),
      );
      const withCi = admitGuildConfig(
        configWithRemote(remote, { _tag: "Checks", requiredChecks: ["build"] }),
      );

      if (expected.kind === "github") {
        expect(Result.isSuccess(withCi)).toBe(true);
        expect(Result.isSuccess(noCi)).toBe(true);
        if (Result.isFailure(noCi)) return;
        const spec = guildInstallation(noCi.success);
        expect(spec.checks["github.merged"]?.observe).toEqual({
          observer: "telar.std/observe/github-pull/1",
          params: {
            repo: { $check: "repo" },
            head: { $check: "head" },
            byRepo: { app: { owner: expected.owner, name: expected.name, base: "main" } },
          },
        });
        const mergedStep = spec.protocols["outcome"]?.steps.find((s) => s.name === "merged");
        expect(mergedStep?.needs).toEqual([
          {
            kind: "check",
            check: "github.merged",
            args: { repo: { $field: "repo" }, head: { $field: "head" } },
          },
        ]);
        return;
      }

      if (expected.kind === "refused") {
        const expectedError = {
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "remote"],
          code: "InvalidRepoRemote",
          reason: `remote ${remote} is on github.com but not <owner>/<name>`,
          fix: "write it as git@github.com:<owner>/<name>.git",
        };
        expect(Result.isFailure(noCi)).toBe(true);
        if (Result.isFailure(noCi)) {
          expect(noCi.failure).toContainEqual(expectedError);
        }
        expect(Result.isFailure(withCi)).toBe(true);
        if (Result.isFailure(withCi)) {
          expect(withCi.failure).toContainEqual(expectedError);
        }
        return;
      }

      expect(Result.isFailure(withCi)).toBe(true);
      if (Result.isFailure(withCi)) {
        expect(withCi.failure).toContainEqual(
          expect.objectContaining({
            stage: "semantic",
            path: ["projects", 0, "repos", 0, "remote"],
            code: "InvalidRepoRemote",
          }),
        );
      }
      expect(Result.isSuccess(noCi)).toBe(true);
      if (Result.isFailure(noCi)) return;
      const spec = guildInstallation(noCi.success);
      expect(spec.checks["github.merged"]?.observe).toBeUndefined();
      const mergedStep = spec.protocols["outcome"]?.steps.find((s) => s.name === "merged");
      expect(mergedStep?.needs).toEqual([
        {
          kind: "any",
          of: [
            {
              kind: "check",
              check: "github.merged",
              args: { repo: { $field: "repo" }, head: { $field: "head" } },
            },
            {
              kind: "check",
              check: "guild.compare-string",
              args: {
                left: { $field: "repo" },
                op: { $literal: "eq" },
                right: { $literal: "app" },
              },
            },
          ],
        },
      ]);
    });
  });

  it("omits the area role from area.open-topic on single-area configs and keeps it on multi-area configs", () => {
    const singleSpec = guildInstallation(
      testConfig({
        accounts: testConfigInput().accounts.map(({ allowedAreas: _a, ...rest }) => rest),
        areas: [{ id: areaId("acme") }],
        projects: [],
      }),
    );
    const singleOpenTopic = singleSpec.protocols["area"]?.steps.find(
      (s) => s.name === "open-topic",
    );
    expect(singleOpenTopic?.needs).toEqual([
      {
        kind: "answer",
        roles: ["user", "chief-of-staff"],
        shape: "area-answer",
        variants: ["OpenTopic"],
      },
    ]);

    const multiSpec = guildInstallation(testConfig(twoAreaInput(50)));
    const multiOpenTopic = multiSpec.protocols["area"]?.steps.find((s) => s.name === "open-topic");
    expect(multiOpenTopic?.needs).toEqual([
      {
        kind: "answer",
        roles: ["area", "user", "chief-of-staff"],
        shape: "area-answer",
        variants: ["OpenTopic"],
      },
    ]);
  });

  it("guides reviewers not to wait on pending CI and builders to keep command outputs concise", () => {
    const spec = guildInstallation(testConfig());
    const reviewerGuide = spec.roles["reviewer"]?.guide;
    expect(reviewerGuide).toContain("pending");
    expect(reviewerGuide).toContain("ci.green");
    expect(reviewerGuide).toContain("completed or failed");
    expect(reviewerGuide).toContain("Ready");

    const builderGuide = spec.roles["builder"]?.guide;
    expect(builderGuide).toContain("concise");
    expect(builderGuide).toContain("tail");
    expect(builderGuide).toContain("bloat context");
  });

  it("guides every asking role to its own question path, never a provider dialog", () => {
    const spec = guildInstallation(testConfig());
    const roles = [
      "builder",
      "verifier",
      "reviewer",
      "lead",
      "architect",
      "chief-of-staff",
      "area",
      "topic",
    ];
    for (const name of roles) {
      expect(spec.roles[name]?.guide, name).toContain("never a provider dialog");
    }
    expect(spec.roles["builder"]?.guide).toContain("Answer Ask with telar answer");
    expect(spec.roles["builder"]?.guide).toContain("priorFindings");
    expect(spec.roles["lead"]?.guide).toContain("LeadEscalation, never a provider dialog");
    expect(spec.roles["topic"]?.guide).toContain("the conversation's Ask");
    const skill = readFileSync(
      path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md"),
      "utf8",
    );
    expect(skill).toContain("never a provider dialog");
    expect(skill).toContain("`priorFindings`");
  });

  it("guides reviewers not to reopen verbatim move PRs solely for exceeding the default diff-size cap", () => {
    const spec = guildInstallation(testConfig());
    const reviewerGuide = spec.roles["reviewer"]?.guide;
    expect(reviewerGuide).toContain('changeKind: "move"');
    expect(reviewerGuide).toContain("diff-size cap");
    expect(reviewerGuide).toContain("result-sizing");
  });

  it("keeps protocol guides and skills/guild/SKILL.md free of runner and repo-specific leaks", () => {
    const spec = guildInstallation(testConfig());
    const guideEntries: { readonly source: string; readonly text: string }[] = [];
    for (const [name, role] of Object.entries(spec.roles)) {
      if (role.guide !== undefined) guideEntries.push({ source: `role:${name}`, text: role.guide });
    }
    for (const [protoName, proto] of Object.entries(spec.protocols)) {
      for (const step of proto.steps) {
        if (step.guide !== undefined) {
          guideEntries.push({ source: `step:${protoName}.${step.name}`, text: step.guide });
        }
      }
    }
    for (const [checkName, check] of Object.entries(spec.checks)) {
      if (check.guide !== undefined) {
        guideEntries.push({ source: `check:${checkName}`, text: check.guide });
      }
    }
    for (const [schemaName, schema] of Object.entries(spec.schemas)) {
      if (schema.kind === "union") {
        for (const [variantName, variant] of Object.entries(schema.variants)) {
          if (variant.guide !== undefined) {
            guideEntries.push({
              source: `schema:${schemaName}.${variantName}`,
              text: variant.guide,
            });
          }
        }
      }
    }
    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    guideEntries.push({ source: "skills/guild/SKILL.md", text: skillText });

    const forbidden: readonly RegExp[] = [
      /\$BB_THREAD_STORAGE/i,
      /\bgit\s+archive\b/i,
      /\bshared build cache/i,
      /\bmutant/i,
      /\bgit\s+apply\b/i,
      /\bbb\s+thread\b/i,
      /\bformal or mutation\b/i,
      /\borigin\/main\b/i,
      /relayed/i,
    ];
    for (const entry of guideEntries) {
      for (const pattern of forbidden) {
        expect(pattern.test(entry.text), `${entry.source} matched ${String(pattern)}`).toBe(false);
      }
    }

    const genericCheckPhrase = "repo-local checks, ADRs, or skills required by the repository's";
    expect(spec.roles["builder"]?.guide).toContain(genericCheckPhrase);
    expect(spec.roles["reviewer"]?.guide).toContain(genericCheckPhrase);
    expect(spec.roles["architect"]?.guide).toContain(genericCheckPhrase);
    expect(spec.roles["architect"]?.guide).toContain("origin/<defaultBranch>");
  });

  it("encodes tiered architect discretion by changeKind and non-prescriptive chief-of-staff orders", () => {
    const spec = guildInstallation(testConfig());
    const architectGuide = spec.roles["architect"]?.guide;
    expect(architectGuide).toContain('changeKind "move"');
    expect(architectGuide).toContain("one focused pass");
    expect(architectGuide).toContain('changeKind "same-shape"');
    expect(architectGuide).toContain("failure modes");
    expect(architectGuide).toContain('changeKind "new-shape"');
    expect(architectGuide).toContain("docs/adr/");
    expect(architectGuide).toContain("explicit deletions");
    expect(architectGuide).toContain("out of scope");

    const cosGuide = spec.roles["chief-of-staff"]?.guide;
    expect(cosGuide).toContain("problem, constraints, and observable doneWhen");
    expect(cosGuide).toContain("pre-baked implementation recipe");
    expect(cosGuide).toContain("design discretion");
    expect(cosGuide).toContain("telar.config.ts");
    expect(cosGuide).toContain("telar check");

    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    expect(skillText).toContain('`changeKind: "move"`');
    expect(skillText).toContain('`changeKind: "same-shape"`');
    expect(skillText).toContain('`changeKind: "new-shape"`');
    expect(skillText).toContain("problem, constraints, and observable `doneWhen`");
    expect(skillText).toContain("pre-baked implementation recipe");
    expect(skillText).toContain("`telar.config.ts`");
    expect(skillText).toContain("`telar check`");
  });

  it("enforces bounded 1-level splits, remembered approvedDesignSize, proof parity, selective recheck, and noOpenEscalation", () => {
    const spec = guildInstallation(testConfig());
    const outcome = spec.protocols["outcome"];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;

    expect(outcome.engineManagedFields?.["approvedDesignSize"]).toEqual({
      default: 1000,
      allowFromParentEffect: false,
    });
    expect(outcome.engineManagedFields?.["outcomeTier"]).toEqual({
      default: "root",
      allowFromParentEffect: true,
    });
    expect(outcome.engineManagedFields?.["readingScope"]).toEqual({
      default: "full",
      allowFromParentEffect: false,
    });

    const designOne = outcome.steps.find((s) => s.name === "design-one");
    expect(designOne?.then).toContainEqual({
      kind: "record-data",
      mode: "set",
      targetField: "approvedDesignSize",
      value: { $field: "estimatedLines" },
    });

    const splitFirstPart = outcome.steps.find((s) => s.name === "split-first-part");
    const splitOpenEffect = splitFirstPart?.then.find(
      (eff) => eff.kind === "open-child" && eff.protocol === "outcome",
    );
    expect(splitOpenEffect).toMatchObject({
      kind: "open-child",
      protocol: "outcome",
      dataMap: { outcomeTier: { $literal: "part" } },
    });
    expect(splitFirstPart?.guide).toContain("flat sibling SplitParts");

    const proveBeforeBuild = outcome.steps.find((s) => s.name === "prove-before-build");
    expect(proveBeforeBuild?.needs).toContainEqual({
      kind: "check",
      check: "guild.compare-string",
      args: {
        left: { $field: "changeKind" },
        op: { $literal: "eq" },
        right: { $literal: "new-shape" },
      },
    });

    const reopenStep = outcome.steps.find((s) => s.name === "reopen");
    expect(reopenStep?.then).toContainEqual({
      kind: "record-data",
      mode: "set",
      targetField: "readingScope",
      value: { $answer: "recheck" },
    });
    const designReopened = outcome.steps.find((s) => s.name === "design-reopened");
    expect(designReopened?.needs).toContainEqual({
      kind: "answer",
      roles: ["lead"],
      shape: "outcome-lead-answer",
      variants: ["ReopenDesign"],
    });

    const resultSizedSteps = outcome.steps
      .filter((s) => s.from === "result-sized")
      .map((s) => s.name);
    expect(resultSizedSteps).toEqual([
      "open-reviewer-reading",
      "open-verifier-reviewer-readings",
      "open-full-readings",
    ]);

    const noOpenEscNeed = {
      kind: "children",
      condition: "ended",
      protocol: "escalation",
      allowEmpty: true,
    };
    const escalateSteps = outcome.steps.filter((s) => s.name.startsWith("escalate-"));
    expect(escalateSteps.length).toBeGreaterThan(0);
    for (const esc of escalateSteps) {
      expect(esc.needs, esc.name).toContainEqual(noOpenEscNeed);
    }
    const escalatedStates = new Set(escalateSteps.map((s) => s.from));
    for (const step of outcome.steps) {
      if (!escalatedStates.has(step.from)) continue;
      if (!step.needs.some((n) => n.kind === "answer")) continue;
      const guarded = step.needs.some(
        (n) =>
          n.kind === "children" &&
          n.condition === "ended" &&
          n.allowEmpty &&
          (n.protocol === undefined || n.protocol === "escalation"),
      );
      expect(guarded, `answer step ${step.name} from ${step.from} must guard escalations`).toBe(
        true,
      );
    }

    expect(outcome.withdraw?.roles).toEqual(["user", "chief-of-staff"]);
    expect(outcome.withdraw?.states).toHaveLength(18);
    expect(outcome.withdraw?.states).not.toContain("merge-requested");
    expect(outcome.withdraw?.states).not.toContain("escalated");
    expect(outcome.withdraw?.states).not.toContain("parts-open");
    expect(outcome.withdraw?.then).toContainEqual(
      expect.objectContaining({
        kind: "call-action",
        action: "guild/action/github-close-outcome-prs/1",
      }),
    );
    const escalationProto = spec.protocols["escalation"];
    const escOrderStep = escalationProto?.steps.find((s) => s.name === "order-outcome");
    expect(escOrderStep?.then).toContainEqual(
      expect.objectContaining({
        kind: "open-child",
        protocol: "outcome",
        under: "conversation",
      }),
    );

    expect(spec.roles["architect"]?.guide).toContain("estLines <= 1000");
    expect(spec.roles["lead"]?.guide).toContain("flat sibling parts");
    expect(outcome.steps.find((s) => s.name === "loop-escalation")?.guide).toContain(
      "LoopEscalation",
    );
    expect(outcome.steps.find((s) => s.name === "escalate-reading")?.guide).toContain(
      "LoopEscalation",
    );
  });

  it("compiles merging -> ci-failed recovery loop with expect: false, ciNotApplicableRepos exclusion, bounds, and guides", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const cfg = testConfig({
      projects: [
        {
          id: projectId("ci-recovery"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "CI recovery verified",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("api"),
              remote: "git@github.com:acme/api.git",
              ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("batch"),
              remote: "git@github.com:acme/batch.git",
              ci: { _tag: "NotApplicable", reason: "no ci" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });

    const spec = guildInstallation(cfg);
    const outcome = spec.protocols["outcome"];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;

    expect(outcome.states).toContain("ci-failed");
    expect(outcome.engineManagedFields?.["ciAfter"]).toEqual({
      default: "",
      allowFromParentEffect: false,
    });

    const ciFailedStep = outcome.steps.find((s) => s.name === "ci-failed");
    expect(ciFailedStep?.from).toBe("merging");
    expect(ciFailedStep?.to).toBe("ci-failed");
    expect(ciFailedStep?.needs).toEqual([
      {
        kind: "check",
        check: "ci.green",
        args: {
          repo: { $field: "repo" },
          head: { $field: "head" },
          after: { $field: "ciAfter" },
          at: { $literal: "head" },
        },
        expect: false,
      },
      {
        kind: "check",
        check: "guild.compare-string",
        args: {
          left: { $field: "repo" },
          op: { $literal: "ne" },
          right: { $literal: "batch" },
        },
      },
    ]);

    const retryCiStep = outcome.steps.find((s) => s.name === "retry-ci");
    expect(retryCiStep?.from).toBe("ci-failed");
    expect(retryCiStep?.to).toBe("merging");
    expect(retryCiStep?.then).toContainEqual({
      kind: "record-data",
      mode: "set",
      targetField: "ciAfter",
      value: { $answer: "after" },
    });
    expect(retryCiStep?.bound).toEqual({ ref: "ci-retries" });
    expect(outcome.bounds?.["ci-retries"]).toEqual({ max: 3, onLimit: "lead" });
    expect(retryCiStep?.guide).toContain("date -u +%Y-%m-%dT%H:%M:%SZ");
    expect(retryCiStep?.guide).toContain("gh run rerun <run> --failed --repo <repo>");
    expect(retryCiStep?.guide).toContain("GitHub");

    for (const stepName of ["result", "already-met"] as const) {
      const resetStep = outcome.steps.find((s) => s.name === stepName);
      expect(resetStep?.then, stepName).toContainEqual({
        kind: "record-data",
        mode: "set",
        targetField: "ciAfter",
        value: { $literal: "" },
      });
    }

    const reopenCiStep = outcome.steps.find((s) => s.name === "reopen-ci-failed");
    expect(reopenCiStep?.from).toBe("ci-failed");
    expect(reopenCiStep?.to).toBe("reopening");
    expect(reopenCiStep?.bound).toEqual({ ref: "merge-reopens" });
    for (const stepName of ["reopen-merging", "reopen-main-failed"] as const) {
      expect(outcome.steps.find((s) => s.name === stepName)?.bound, stepName).toEqual({
        ref: "merge-reopens",
      });
    }
    expect(outcome.bounds?.["merge-reopens"]).toEqual(outcome.bounds?.["reopens"]);
    expect(reopenCiStep?.then).toContainEqual({
      kind: "record-data",
      mode: "set",
      targetField: "readingScope",
      value: { $answer: "recheck" },
    });

    const ciLoopEscStep = outcome.steps.find((s) => s.name === "ci-loop-escalation");
    expect(ciLoopEscStep?.from).toBe("ci-failed");
    expect(ciLoopEscStep?.to).toBe("escalated");
    expect(ciLoopEscStep?.needs).toContainEqual({
      kind: "any",
      of: [
        { kind: "bound-reached", step: "retry-ci" },
        { kind: "bound-reached", step: "reopen-ci-failed" },
      ],
    });

    const escalateCiStep = outcome.steps.find((s) => s.name === "escalate-ci-failed");
    expect(escalateCiStep?.from).toBe("ci-failed");
    expect(escalateCiStep?.to).toBe("ci-failed");

    const leadSchema = spec.schemas["outcome-lead-answer"];
    expect(leadSchema?.kind).toBe("union");
    if (leadSchema?.kind === "union") {
      const retryVariant = leadSchema.variants["RetryCi"];
      expect(retryVariant?.guide).toContain("gh run rerun <run> --failed --repo <repo>");
      expect(retryVariant?.kind).toBe("struct");
      if (retryVariant?.kind === "struct") {
        expect(retryVariant.fields["after"]?.schema).toMatchObject({
          kind: "string",
          nonEmpty: true,
          validator: "telar.std/iso-utc/1",
        });
      }
    }
    expect(spec.roles["lead"]?.guide).toContain("ci-failed");
    expect(spec.roles["lead"]?.guide).toContain("RetryCi");
    expect(spec.roles["lead"]?.guide).toContain("gh run rerun <run> --failed --repo <repo>");

    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    expect(skillText).toContain("`RetryCi`");
    expect(skillText).toContain("`ci-failed`");
    expect(skillText).toContain("gh run rerun <run> --failed --repo <repo>");
  });

  it("compiles executable escalation resolution steps, scoped waiver merge gate, one-shot guards, and updated guides", () => {
    const spec = guildInstallation(testConfig());
    const outcome = spec.protocols["outcome"];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;

    for (const field of [
      "escalatedFrom",
      "waivedRound",
      "waiverUsed",
      "extraReopenUsed",
      "extraDesignReopenUsed",
      "extraCiRetryUsed",
    ] as const) {
      expect(outcome.engineManagedFields?.[field], field).toEqual({
        default: "none",
        allowFromParentEffect: false,
      });
    }
    const outcomeData = spec.schemas["outcome-data"];
    const outcomeOpenData = spec.schemas["outcome-open-data"];
    expect([outcomeData?.kind, outcomeOpenData?.kind]).toEqual(["struct", "struct"]);
    if (outcomeData?.kind === "struct" && outcomeOpenData?.kind === "struct") {
      for (const field of ["waivedReason", "waivedFollowUp", "waivedFindings"] as const) {
        expect(field in outcomeData.fields, field).toBe(true);
        expect(field in outcomeOpenData.fields, field).toBe(false);
      }
    }

    expect(outcome.steps.find((s) => s.name === "escalation-ended")).toBeUndefined();

    for (const [stepName, origin] of [
      ["design-loop-escalation", "shaped"],
      ["loop-escalation", "reading"],
      ["ci-loop-escalation", "ci-failed"],
      ["merging-loop-escalation", "merging"],
    ] as const) {
      const loopStep = outcome.steps.find((s) => s.name === stepName);
      expect(loopStep?.to, stepName).toBe("escalated");
      expect(loopStep?.then, stepName).toContainEqual({
        kind: "record-data",
        mode: "set",
        targetField: "escalatedFrom",
        value: { $literal: origin },
      });
    }
    const readingLoopStep = outcome.steps.find((s) => s.name === "loop-escalation");
    expect(readingLoopStep?.needs).toContainEqual({
      kind: "children",
      condition: "ended",
      protocol: "reading",
      where: { childField: "round", parentField: "round" },
      allowEmpty: false,
    });

    const resSteps = outcome.steps.filter((s) => s.from === "escalated");
    expect(resSteps.map((s) => s.name)).toEqual([
      "accept-with-waiver",
      "grant-extra-reopen",
      "grant-extra-design-reopen",
      "grant-extra-ci-retry",
      "end-escalation",
    ]);
    for (const s of resSteps) {
      const ansNeed = s.needs.find((n) => n.kind === "answer");
      expect(ansNeed, s.name).toMatchObject({
        kind: "answer",
        roles: ["user", "chief-of-staff"],
        shape: "outcome-escalation-resolution",
      });
      expect(s.needs, s.name).toContainEqual({
        kind: "children",
        condition: "ended",
        protocol: "escalation",
        allowEmpty: true,
      });
    }

    for (const boundName of [
      "waivers",
      "extra-reopens",
      "extra-design-reopens",
      "extra-ci-retries",
    ] as const) {
      expect(outcome.bounds?.[boundName], boundName).toEqual({
        max: 2,
        onLimit: "chief-of-staff",
      });
    }

    const acceptWaiver = outcome.steps.find((s) => s.name === "accept-with-waiver");
    expect(acceptWaiver?.to).toBe("accepted");
    expect(acceptWaiver?.bound).toEqual({ ref: "waivers" });
    expect(acceptWaiver?.then).toContainEqual({
      kind: "record-data",
      mode: "set",
      targetField: "waivedRound",
      value: { $field: "round" },
    });

    const mergeStep = outcome.steps.find((s) => s.name === "merge");
    expect(mergeStep?.needs).toContainEqual({
      kind: "any",
      of: [
        {
          kind: "children",
          condition: "ended-in",
          protocol: "reading",
          state: "ready",
          where: { childField: "round", parentField: "round" },
          allowEmpty: false,
        },
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "waivedRound" },
            op: { $literal: "eq" },
            right: { $field: "round" },
          },
        },
      ],
    });
    expect(mergeStep?.needs).toContainEqual({ kind: "authorization", class: "merge" });

    const resSchema = spec.schemas["outcome-escalation-resolution"];
    expect(resSchema?.kind).toBe("union");
    if (resSchema?.kind === "union") {
      expect(Object.keys(resSchema.variants)).toEqual([
        "AcceptWithWaiver",
        "GrantExtraReopen",
        "GrantExtraDesignReopen",
        "GrantExtraCiRetry",
        "EndEscalation",
      ]);
      const ciRetryVariant = resSchema.variants["GrantExtraCiRetry"];
      expect(ciRetryVariant?.kind).toBe("struct");
      if (ciRetryVariant?.kind === "struct") {
        expect(ciRetryVariant.fields["after"]?.schema).toMatchObject({
          kind: "string",
          nonEmpty: true,
          validator: "telar.std/iso-utc/1",
        });
      }
    }

    expect(spec.roles["lead"]?.guide).toContain("AcceptWithWaiver");
    expect(spec.roles["chief-of-staff"]?.guide).toContain("AcceptWithWaiver");
    expect(spec.roles["chief-of-staff"]?.guide).toContain("GrantExtraReopen");
    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    expect(skillText).toContain("`AcceptWithWaiver`");
    expect(skillText).toContain("`GrantExtraReopen`");
    expect(skillText).toContain("`GrantExtraDesignReopen`");
    expect(skillText).toContain("`GrantExtraCiRetry`");
    expect(skillText).toContain("`EndEscalation`");
  });

  it("forks accepted by resultKind so only a Built result enters the merge path", () => {
    const outcome = guildInstallation(testConfig()).protocols["outcome"];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;
    expect(outcome.engineManagedFields?.["resultKind"]).toEqual({
      default: "built",
      allowFromParentEffect: false,
    });
    const setsResultKind = (stepName: string, kind: string) =>
      expect(outcome.steps.find((s) => s.name === stepName)?.then, stepName).toContainEqual({
        kind: "record-data",
        mode: "set",
        targetField: "resultKind",
        value: { $literal: kind },
      });
    setsResultKind("result", "built");
    setsResultKind("already-met", "already-met");
    for (const stepName of ["accept", "accept-with-waiver"]) {
      expect(outcome.steps.find((s) => s.name === stepName)?.to, stepName).toBe("accepted");
    }
    expect(
      outcome.steps
        .filter((s) => s.from === "accepted")
        .map((s) => ({ name: s.name, to: s.to, needs: s.needs })),
    ).toEqual([
      { name: "to-merge", to: "merging", needs: [resultKindIs("built")] },
      { name: "already-met-released", to: "released", needs: [resultKindIs("already-met")] },
    ]);
    const intoReleased = outcome.steps.filter((s) => s.to === "released" && s.from !== "released");
    expect(intoReleased.map((s) => [s.name, s.from])).toEqual([
      ["already-met-released", "accepted"],
      ["already-met-merge-requested-released", "merge-requested"],
      ["released", "release-waiting"],
    ]);
    // Only an AlreadyMet outcome leaves merge-requested without github.merged.
    expect(
      outcome.steps.find((s) => s.name === "already-met-merge-requested-released")?.needs,
    ).toEqual([resultKindIs("already-met")]);
  });

  it("guards an AlreadyMet head to the default branch in its contract, readers, waiver and lead guides", () => {
    const spec = guildInstallation(testConfig());
    const outcome = spec.protocols["outcome"];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;
    const result = spec.schemas["outcome-build-result"];
    expect(result?.kind).toBe("union");
    if (result?.kind === "union") {
      const alreadyMet = result.variants["AlreadyMet"];
      expect(alreadyMet?.kind).toBe("struct");
      if (alreadyMet?.kind === "struct") {
        expect(alreadyMet.fields["head"]?.schema).toMatchObject({
          description:
            "Commit id already on the repo's default branch that meets the order; a head not on the default branch is answered Built with a pull request instead",
        });
      }
    }
    for (const stepName of [
      "open-reviewer-reading",
      "open-verifier-reviewer-readings",
      "open-full-readings",
    ]) {
      for (const effect of outcome.steps.find((s) => s.name === stepName)?.then ?? []) {
        if (effect.kind === "open-child") {
          expect(effect.dataMap["resultKind"], stepName).toEqual({ $field: "resultKind" });
        }
      }
    }
    expect(spec.protocols["reading"]?.engineManagedFields?.["resultKind"]).toEqual({
      default: "built",
      allowFromParentEffect: true,
    });
    const isAncestor =
      "git fetch origin && git merge-base --is-ancestor <head> origin/<defaultBranch>";
    expect(spec.roles["reviewer"]?.guide).toContain(
      `When your reading case's resultKind is "already-met", verify that its head is on the repo's default branch (${isAncestor}) and answer Reopen when it is not.`,
    );
    expect(spec.roles["architect"]?.guide).toContain(
      `On an architect reading whose resultKind is "already-met", verify that its head is on the repo's default branch (${isAncestor}) and answer Reopen when it is not.`,
    );
    expect(spec.roles["lead"]?.guide).toContain(
      "After Accept on an AlreadyMet result no Merge is owed: the outcome moves to released by itself.",
    );
    expect(outcome.steps.find((s) => s.name === "accept-with-waiver")?.guide).toContain(
      "A waiver on an AlreadyMet round never waives that its head is on the default branch.",
    );
    const resolution = spec.schemas["outcome-escalation-resolution"];
    if (resolution?.kind === "union") {
      const waiver = resolution.variants["AcceptWithWaiver"];
      if (waiver?.kind === "struct") {
        expect(waiver.fields["reason"]?.schema).toMatchObject({
          description: "Why accepting this reviewed result with these deferred findings is safe",
        });
      }
    }
  });

  it("exposes required kind enum on OpenTopic and forwards it to the child conversation", () => {
    const spec = guildInstallation(testConfig());
    const areaAnswer = spec.schemas["area-answer"];
    expect(areaAnswer?.kind).toBe("union");
    if (areaAnswer?.kind === "union") {
      const openTopicVariant = areaAnswer.variants["OpenTopic"];
      expect(openTopicVariant?.kind).toBe("struct");
      if (openTopicVariant?.kind === "struct") {
        expect(openTopicVariant.fields["kind"]?.optional).toBeUndefined();
        expect(openTopicVariant.fields["kind"]?.schema).toMatchObject({
          kind: "enum",
          values: ["subject", "person", "ritual"],
        });
      }
    }
    const openStep = spec.protocols["area"]?.steps.find((s) => s.name === "open-topic");
    const openChildEffect = openStep?.then?.find(
      (effect) => effect.kind === "open-child" && effect.protocol === "conversation",
    );
    expect(openChildEffect?.kind).toBe("open-child");
    if (openChildEffect?.kind === "open-child") {
      expect(openChildEffect.dataMap["kind"]).toEqual({ $answer: "kind" });
    }
    expect(spec.roles["chief-of-staff"]?.guide).toContain('"subject"');
    expect(spec.roles["chief-of-staff"]?.guide).toContain('"person"');
    expect(spec.roles["chief-of-staff"]?.guide).toContain('"ritual"');
    expect(spec.roles["area"]?.guide).toContain('"subject"');
    expect(spec.roles["area"]?.guide).toContain('"person"');
    expect(spec.roles["area"]?.guide).toContain('"ritual"');
  });

  it("projects repo docsPath into rules and carries multi-instance and perfect-docs guidance in roles and skill", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    const specWithDocs = guildInstallation(
      testConfig({
        projects: [
          {
            ...baseProj,
            id: projectId("lib-proj"),
            kinds: [kindId("library")],
            productionReady: false,
            repos: [
              { ...baseRepo, id: repoId("with-docs"), docsPath: "docs" },
              {
                ...baseRepo,
                id: repoId("no-docs"),
                remote: "git@github.com:org/no-docs.git",
              },
            ],
          },
          {
            ...baseProj,
            id: projectId("docs-proj"),
            kinds: [kindId("docs")],
            productionReady: false,
            repos: [
              {
                id: repoId("site-docs"),
                remote: "git@github.com:org/site-docs.git",
                defaultBranch: "main",
                idealPath: "docs/ideal.md",
              },
            ],
          },
        ],
      }),
    );

    expect(specWithDocs.rules).toMatchObject({
      projects: {
        "lib-proj": {
          repos: [{ id: "with-docs", docsPath: "docs" }, { id: "no-docs" }],
        },
        "docs-proj": {
          repos: [{ id: "site-docs", docsPath: "docs" }],
        },
      },
    });
    const projectsRule: unknown =
      specWithDocs.rules !== undefined ? Reflect.get(specWithDocs.rules, "projects") : undefined;
    const libProjRule: unknown =
      typeof projectsRule === "object" && projectsRule !== null
        ? Reflect.get(projectsRule, "lib-proj")
        : undefined;
    const libRepos: unknown =
      typeof libProjRule === "object" && libProjRule !== null
        ? Reflect.get(libProjRule, "repos")
        : undefined;
    expect(Array.isArray(libRepos)).toBe(true);
    if (Array.isArray(libRepos)) {
      expect(libRepos[1]).not.toHaveProperty("docsPath");
    }

    // Multi-instance chief-of-staff guidance
    expect(specWithDocs.roles["chief-of-staff"]?.guide).toContain("telar status --all");
    expect(specWithDocs.roles["chief-of-staff"]?.guide).not.toContain("--since 1d");
    expect(specWithDocs.roles["chief-of-staff"]?.guide).toContain("telar pause <instance>");
    expect(specWithDocs.roles["chief-of-staff"]?.guide).toContain("telar resume <instance>");

    // perfect-docs guidance on architect, builder, reviewer (exempt on move, explicit docsPaths lookup, no contradiction on reviewer)
    for (const roleName of ["architect", "builder", "reviewer"] as const) {
      expect(specWithDocs.roles[roleName]?.guide, roleName).toContain("docsPaths");
      expect(specWithDocs.roles[roleName]?.guide, roleName).toContain("docsPath");
      expect(specWithDocs.roles[roleName]?.guide, roleName).toContain("perfect-docs");
      expect(specWithDocs.roles[roleName]?.guide, roleName).toContain('"move"');
    }
    expect(specWithDocs.roles["reviewer"]?.guide).toContain("repo and docsPaths");
    expect(specWithDocs.roles["reviewer"]?.guide).not.toContain("cases[]");
    expect(specWithDocs.roles["reviewer"]?.guide).toContain("ignore unrelated global skill packs");
    expect(specWithDocs.roles["reviewer"]?.guide).not.toContain("repo-local skills only");

    // outcome engine-managed docsPaths by project + reading forwarding of repo and docsPaths
    expect(specWithDocs.protocols["outcome"]?.engineManagedFields?.["docsPaths"]).toEqual({
      allowFromParentEffect: false,
      byField: {
        field: "project",
        values: {
          "lib-proj": [{ repo: "with-docs", docsPath: "docs" }],
          "docs-proj": [{ repo: "site-docs", docsPath: "docs" }],
        },
      },
      default: [],
    });
    const openRevReading = specWithDocs.protocols["outcome"]?.steps.find(
      (s) => s.name === "open-reviewer-reading",
    );
    const readingChildEffect = openRevReading?.then?.find(
      (e) => e.kind === "open-child" && e.protocol === "reading",
    );
    expect(readingChildEffect?.kind).toBe("open-child");
    if (readingChildEffect?.kind === "open-child") {
      expect(readingChildEffect.dataMap["repo"]).toEqual({ $field: "repo" });
      expect(readingChildEffect.dataMap["docsPaths"]).toEqual({ $field: "docsPaths" });
    }

    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    expect(skillText).toContain("`telar status --all`");
    expect(skillText).not.toContain("--since 1d");
    expect(skillText).toContain("`telar pause <instance>`");
    expect(skillText).toContain("`telar resume <instance>`");
    expect(skillText).toContain("`perfect-docs`");
    expect(skillText).toContain("`docsPath`");
    expect(skillText).toContain("`docsPaths`");
    expect(skillText).toContain("`telar case <id>`");
    expect(skillText).not.toContain(".cases");
    expect(skillText).not.toContain("cases[]");
    expect(skillText).not.toContain("repo-local skills only");
  });

  it("carries interface-as-test-surface and named companion skill guidance on technical roles and skill", () => {
    const spec = guildInstallation(testConfig());
    for (const roleName of ["architect", "builder", "verifier", "reviewer"] as const) {
      expect(spec.roles[roleName]?.guide?.toLowerCase(), roleName).toContain(
        "interface is the test surface",
      );
    }
    expect(spec.roles["architect"]?.guide).toContain("codebase-design");
    expect(spec.roles["architect"]?.guide).toContain("pstack:architect");
    expect(spec.roles["builder"]?.guide).toContain(
      "pstack:principle-test-behavior-not-implementation",
    );
    expect(spec.roles["builder"]?.guide).toContain("pstack:deslop");
    expect(spec.roles["builder"]?.guide).toContain("pstack:no-comments");
    expect(spec.roles["verifier"]?.guide).toContain(
      "pstack:principle-test-behavior-not-implementation",
    );
    expect(spec.roles["reviewer"]?.guide).toContain(
      "pstack:principle-test-behavior-not-implementation",
    );
    expect(spec.roles["reviewer"]?.guide).toContain("pstack:thermo-nuclear-code-quality-review");

    for (const coordRole of ["lead", "chief-of-staff", "area", "topic"] as const) {
      expect(spec.roles[coordRole]?.guide ?? "", coordRole).not.toContain("pstack:");
      expect(spec.roles[coordRole]?.guide ?? "", coordRole).not.toContain("poteto-mode");
    }

    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    expect(skillText).toContain("`codebase-design`");
    expect(skillText).toContain("`pstack:architect`");
    expect(skillText).toContain("`pstack:principle-test-behavior-not-implementation`");
    expect(skillText).toContain("`pstack:deslop`");
    expect(skillText).toContain("`pstack:no-comments`");
    expect(skillText).toContain("`pstack:thermo-nuclear-code-quality-review`");
  });

  it("wires delegation protocol, Delegate variant, and instance.case observer only when federation: true", () => {
    const isolatedSpec = guildInstallation(testConfig());
    expect(isolatedSpec.protocols["delegation"]).toBeUndefined();
    expect(isolatedSpec.checks["instance.case"]).toBeUndefined();
    expect(isolatedSpec.roster.grants["telar.std"]?.instances).toBeUndefined();
    expect(isolatedSpec.protocols["conversation"]?.children).not.toContain("delegation");

    const fedSpec = guildInstallation(testConfig({ federation: true }));
    expect(fedSpec.roster.grants["telar.std"]?.instances).toEqual(["*"]);
    expect(fedSpec.protocols["conversation"]?.children).toContain("delegation");
    expect(fedSpec.protocols["escalation"]?.children).not.toContain("delegation");
    expect(fedSpec.checks["instance.case"]?.observe).toEqual({
      observer: "telar.std/observe/instance-case/1",
      params: {
        instance: { $check: "instance" },
        case: { $check: "case" },
        failStates: { $check: "failStates" },
      },
    });
    const delegation = fedSpec.protocols["delegation"];
    expect(delegation).toBeDefined();
    expect(delegation?.states).toEqual(["tracking", "attention", "done"]);
    expect(delegation?.start).toBe("tracking");
    expect(delegation?.final).toEqual(["done"]);
    expect(delegation?.bounds?.["resume-tracking"]).toEqual({
      max: 5,
      onLimit: "chief-of-staff",
    });
    expect(fedSpec.roles["chief-of-staff"]?.guide).toContain("telar check --all");
    expect(fedSpec.roles["chief-of-staff"]?.guide).not.toContain("holder.thread");
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "telar", targetCase: "c-000001" }),
    ).toEqual({ holds: true });
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "home", targetCase: "c-9999999" }),
    ).toEqual({ holds: true });
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "../foo", targetCase: "c-000001" }),
    ).toEqual({ holds: false });
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "Bad_Name", targetCase: "c-000001" }),
    ).toEqual({ holds: false });
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "telar", targetCase: "not-a-case" }),
    ).toEqual({ holds: false });
  });

  it("compiles mutually exclusive auto-close-released and lead/chief-of-staff guide parity", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const measuredOnlyCfg = testConfig({
      projects: [
        {
          id: projectId("measured"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Measured repo",
          productionReady: false,
          repos: [{ ...baseRepo, id: repoId("m-repo"), measureCommand: ["just", "measure"] }],
        },
      ],
    });
    const measuredOutcome = guildInstallation(measuredOnlyCfg).protocols["outcome"];
    expect(measuredOutcome?.steps.find((s) => s.name === "auto-close-released")).toBeUndefined();

    const mixedCfg = testConfig({
      projects: [
        {
          id: projectId("mixed"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Mixed repos",
          productionReady: false,
          repos: [
            { ...baseRepo, id: repoId("m-repo"), measureCommand: ["just", "measure"] },
            { ...baseRepo, id: repoId("na-repo-a") },
            { ...baseRepo, id: repoId("na-repo-b") },
          ],
        },
      ],
    });
    const spec = guildInstallation(mixedCfg);
    const outcome = spec.protocols["outcome"];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;

    const autoClose = outcome.steps.find((s) => s.name === "auto-close-released");
    expect(autoClose?.from).toBe("released");
    expect(autoClose?.to).toBe("closed");
    expect(autoClose?.needs).toContainEqual({
      kind: "check",
      check: "guild.compare-string",
      args: { left: { $field: "seenBy" }, op: { $literal: "eq" }, right: { $literal: "none" } },
    });
    expect(autoClose?.needs).toContainEqual({
      kind: "any",
      of: [
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "repo" },
            op: { $literal: "eq" },
            right: { $literal: "na-repo-a" },
          },
        },
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "repo" },
            op: { $literal: "eq" },
            right: { $literal: "na-repo-b" },
          },
        },
      ],
    });
    const endAtReleased = outcome.steps.find((s) => s.name === "end-at-released");
    for (const naRepo of ["na-repo-a", "na-repo-b"] as const) {
      expect(endAtReleased?.needs).toContainEqual({
        kind: "check",
        check: "guild.compare-string",
        args: { left: { $field: "repo" }, op: { $literal: "ne" }, right: { $literal: naRepo } },
      });
    }

    expect(spec.roles["lead"]?.guide).toContain('Reopen(recheck: "reviewer")');
    expect(spec.roles["lead"]?.guide).toContain("merge conflicts");
    expect(spec.roles["lead"]?.guide).toContain('seenBy == "none"');
    expect(spec.roles["lead"]?.guide).toContain("measureCommand");
    expect(spec.roles["chief-of-staff"]?.guide).toContain(
      "Reserve GrantExtraReopen for genuine blocking defects",
    );
    expect(spec.roles["chief-of-staff"]?.guide).toContain("prefer AcceptWithWaiver");

    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    expect(skillText).toContain('`Reopen(recheck: "reviewer")`');
    expect(skillText).toContain("merge conflicts");
    expect(skillText).toContain('`seenBy == "none"`');
    expect(skillText).toContain("`measureCommand`");
    expect(skillText).toContain("Reserve `GrantExtraReopen` for genuine blocking defects");
    expect(skillText).toContain("prefer `AcceptWithWaiver`");
  });

  it("declares display titles/fields, one-line guides, and the build slot with reopen priority", () => {
    const spec = guildInstallation(testConfig({ federation: true, slots: { build: 2 } }));
    for (const name of [
      "area",
      "conversation",
      "escalation",
      "delegation",
      "hold",
      "outcome",
      "consult",
      "reading",
    ] as const) {
      const proto = spec.protocols[name];
      expect(proto, name).toBeDefined();
      expect(proto?.display?.title, `${name}.display.title`).toBeTruthy();
      expect(proto?.display?.fields?.length ?? 0, `${name}.display.fields`).toBeGreaterThan(0);
      expect(proto?.guide, `${name}.guide`).toBeTruthy();
      expect(proto?.guide, `${name}.guide single-line`).not.toContain("\n");
    }

    const outcome = spec.protocols["outcome"];
    expect(outcome?.slots).toEqual({ build: ["proving", "building", "consulting"] });
    expect(spec.roster.slots).toEqual({ build: 2 });
    expect(guildInstallation(testConfig()).roster.slots).toBeUndefined();

    for (const stepName of [
      "build",
      "prove-before-build",
      "resume-reopened",
      "extra-reopen-resume-build",
      "extra-reopen-round",
    ] as const) {
      const s = outcome?.steps.find((st) => st.name === stepName);
      expect(s?.needs, stepName).toContainEqual({ kind: "slot", slot: "build" });
    }
    for (const reopenStep of [
      "reopen",
      "reopen-merging",
      "reopen-ci-failed",
      "reopen-merge-requested",
      "reopen-main-failed",
    ] as const) {
      expect(outcome?.steps.find((st) => st.name === reopenStep)?.to, reopenStep).toBe("reopening");
    }
  });

  it("declares protocol display sections on decision protocols and RoleBriefMap briefs on all 11 roles (delegation only when federated)", () => {
    const decisionProtocols = new Set(["conversation", "escalation", "outcome", "consult"]);
    for (const federation of [false, true] as const) {
      const spec = guildInstallation(testConfig({ federation }));
      const expectedProtocols = [
        "area",
        "conversation",
        "escalation",
        "outcome",
        "reading",
        "consult",
        "hold",
        ...(federation ? ["delegation"] : []),
      ];
      for (const pname of expectedProtocols) {
        const display = spec.protocols[pname]?.display;
        expect(display?.title, `${pname} display.title`).toBeTruthy();
        expect(display?.fields?.length, `${pname} display.fields`).toBeGreaterThan(0);
        if (decisionProtocols.has(pname)) {
          expect(display?.sections, `${pname} display.sections`).toEqual([
            {
              view: "decisions",
              args: { case: "$case" },
              show: ["ts", "role", "decision"],
              limit: 3,
            },
          ]);
        }
      }

      const roleNames = Object.keys(spec.roles);
      expect(roleNames).toHaveLength(11);
      for (const rname of roleNames) {
        const brief = spec.roles[rname]?.brief;
        expect(brief, `${rname} brief`).toBeDefined();
        expect(Array.isArray(brief), `${rname} brief is RoleBriefMap`).toBe(false);
        expect(JSON.stringify(brief), `${rname} brief includes decisions`).toContain("decisions");
        const hasDelegation =
          brief !== undefined && !Array.isArray(brief) && Object.hasOwn(brief, "delegation");
        const shouldHaveDelegation = federation && (rname === "user" || rname === "chief-of-staff");
        expect(hasDelegation, `${rname} federation=${String(federation)}`).toBe(
          shouldHaveDelegation,
        );
        expect(spec.roles[rname]?.guide ?? "", `${rname} guide has no .cases`).not.toMatch(
          /\.cases|cases\[\]/,
        );
      }
    }
  });

  it("guides lead to answer Go once shaped, rely on the build slot, and never hold Go with telar wait for the build limit", () => {
    const spec = guildInstallation(testConfig({ federation: true, slots: { build: 2 } }));
    const leadGuide = spec.roles["lead"]?.guide ?? "";
    const goStepGuide = spec.protocols["outcome"]?.steps.find((s) => s.name === "go")?.guide ?? "";
    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    const leadSkillMatch = /### lead\n([\s\S]*?)\n### /.exec(skillText);
    const leadSkillSection = leadSkillMatch?.[1] ?? "";
    expect(leadSkillSection.length).toBeGreaterThan(0);

    for (const [label, text] of [
      ["lead.guide", leadGuide],
      ["outcome.step(go).guide", goStepGuide],
      ["skills/guild/SKILL.md#lead", leadSkillSection],
    ] as const) {
      expect(text, `${label} shaped Go`).toMatch(/shaped.*Go|Go.*shaped/i);
      expect(text, `${label} build slot holds in going`).toMatch(
        /build`?\s+slot holds it in `?going`? until a slot frees/i,
      );
      expect(text, `${label} never count or hold Go`).toMatch(
        /never count slots or hold `?Go`? back with `?telar wait`? for the build limit/i,
      );
    }

    for (const [label, text] of [
      ["lead.guide", leadGuide],
      ["skills/guild/SKILL.md#lead", leadSkillSection],
    ] as const) {
      expect(text, `${label} keeps telar wait for real dependencies`).toMatch(
        /Keep `?telar wait`? for real dependencies on another open case ending or an observed check passing, never to hold `?Go`? back for the build limit/i,
      );
    }

    const allGuides: readonly (readonly [string, string])[] = [
      ...Object.entries(spec.roles).map(
        ([name, decl]) => [`role:${name}`, decl.guide ?? ""] as const,
      ),
      ...Object.entries(spec.protocols).flatMap(([protoName, proto]) => [
        [`protocol:${protoName}`, proto.guide ?? ""] as const,
        ...proto.steps.map((s) => [`step:${protoName}.${s.name}`, s.guide ?? ""] as const),
      ]),
      ["skills/guild/SKILL.md", skillText],
    ];

    for (const [source, text] of allGuides) {
      expect(text, `${source} must not tell seats to Go the moment a slot frees`).not.toMatch(
        /\bthe moment\s+a\s+(?:build\s+)?slot\s+frees?\b|\bgo\s+(?:the moment|as soon as|when)\s+a\s+(?:build\s+)?slot\s+frees?\b/i,
      );
      for (const match of text.matchAll(/\bhold\s+`?go`?\b/gi)) {
        const prefix = text.slice(Math.max(0, (match.index ?? 0) - 40), match.index ?? 0);
        expect(prefix, `${source} hold Go must be negated`).toMatch(/\bnever\b/i);
      }
    }
  });

  it("enforces github:token on HTTPS guild GitHub observers at admission and permits loopback HTTP", () => {
    const cfg = testConfig();
    const world = guildWorld(cfg);
    const spec = guildInstallation(cfg, { world });
    expect(spec.roster.grants["guild"]?.network?.[0]?.secrets).toEqual(["github:token"]);

    const stripSecrets = (secrets: readonly string[] | undefined) => {
      const guildGrant = world.grants["guild"];
      if (guildGrant === undefined) throw new Error("missing guild grant");
      return {
        ...world,
        grants: {
          ...world.grants,
          guild: {
            ...guildGrant,
            network: (guildGrant.network ?? []).map((n) => {
              const { secrets: _old, ...rest } = n;
              return secrets === undefined ? rest : { ...rest, secrets };
            }),
          },
        },
      };
    };

    expect(() => guildInstallation(cfg, { world: stripSecrets(undefined) })).toThrow(
      /github:token/,
    );
    expect(() =>
      guildInstallation(cfg, { world: stripSecrets(["env:GH_TOKEN", "env:GITHUB_TOKEN"]) }),
    ).toThrow(/github:token/);

    // Wrong-path grants must fail admission even when carrying github:token
    const wrongPathWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET"],
          pathPrefixes: ["/user"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: wrongPathWorld })).toThrow(/\/repos\//);

    // Partial-segment prefix confusion and overly narrow sub-path grants must fail admission
    const partialSegmentWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/team/api-servic", "/repos/team/shared-lib/"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: partialSegmentWorld })).toThrow(
      /\/repos\/team\/api-service\//,
    );

    const subEndpointWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/team/api-service/pulls/", "/repos/team/shared-lib/"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: subEndpointWorld })).toThrow(
      /\/repos\/team\/api-service\//,
    );

    // Valid repo-scoped and per-endpoint grants covering all declared endpoints must stay admitted
    const repoScopedWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/team/api-service/", "/repos/team/shared-lib/"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: repoScopedWorld })).not.toThrow();

    const ownerScopedWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/team"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: ownerScopedWorld })).not.toThrow();

    const perEndpointGetPrefixes = [
      "/repos/team/api-service/commits",
      "/repos/team/api-service/pulls",
      "/repos/team/api-service/contents",
      "/repos/team/api-service/releases/latest",
      "/repos/team/api-service/compare",
      "/repos/team/shared-lib/commits",
      "/repos/team/shared-lib/pulls",
      "/repos/team/shared-lib/contents",
      "/repos/team/shared-lib/releases/latest",
      "/repos/team/shared-lib/compare",
    ] as const;
    const perEndpointPatchPrefixes = [
      "/repos/team/api-service/pulls/",
      "/repos/team/shared-lib/pulls/",
    ] as const;
    const perEndpointWorld = {
      ...world,
      grants: {
        ...world.grants,
        guild: {
          ...world.grants["guild"],
          network: [
            {
              scheme: "https" as const,
              authority: "api.github.com",
              methods: ["GET"] as const,
              pathPrefixes: perEndpointGetPrefixes,
              secrets: ["github:token"] as const,
            },
            {
              scheme: "https" as const,
              authority: "api.github.com",
              methods: ["PATCH"] as const,
              pathPrefixes: perEndpointPatchPrefixes,
              secrets: ["github:token"] as const,
            },
          ],
        },
      },
    };
    expect(() => guildInstallation(cfg, { world: perEndpointWorld })).not.toThrow();

    // Missing any single required endpoint (e.g. releases/latest or exact GET /pulls) must fail admission
    const missingReleasePrefixes: readonly [string, ...string[]] = [
      perEndpointGetPrefixes[0],
      ...perEndpointGetPrefixes.slice(1).filter((p) => !p.endsWith("/releases/latest")),
    ];
    const missingReleaseWorld = {
      ...perEndpointWorld,
      grants: {
        ...perEndpointWorld.grants,
        guild: {
          ...perEndpointWorld.grants["guild"],
          network: perEndpointWorld.grants["guild"].network.map((grant, idx) =>
            idx === 0 ? { ...grant, pathPrefixes: missingReleasePrefixes } : grant,
          ),
        },
      },
    };
    expect(() => guildInstallation(cfg, { world: missingReleaseWorld })).toThrow(
      /\/releases\/latest/,
    );

    const trailingSlashPullsPrefixes: readonly [string, ...string[]] = [
      perEndpointGetPrefixes[0],
      ...perEndpointGetPrefixes.slice(1).map((p) => (p.endsWith("/pulls") ? `${p}/` : p)),
    ];
    const trailingSlashPullsGetWorld = {
      ...perEndpointWorld,
      grants: {
        ...perEndpointWorld.grants,
        guild: {
          ...perEndpointWorld.grants["guild"],
          network: perEndpointWorld.grants["guild"].network.map((grant, idx) =>
            idx === 0 ? { ...grant, pathPrefixes: trailingSlashPullsPrefixes } : grant,
          ),
        },
      },
    };
    expect(() => guildInstallation(cfg, { world: trailingSlashPullsGetWorld })).toThrow(
      /GET https:\/\/api\.github\.com\/repos\/team\/api-service\/pulls /,
    );

    // Missing PATCH method for github-close-outcome-prs action must fail admission
    const getOnlyWorld = {
      ...world,
      grants: {
        ...world.grants,
        guild: {
          ...world.grants["guild"],
          network: (world.grants["guild"]?.network ?? []).map((n) => ({
            ...n,
            methods: ["GET"] as const,
          })),
        },
      },
    };
    expect(() => guildInstallation(cfg, { world: getOnlyWorld })).toThrow(/PATCH/);

    const loopbackWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "http",
          authority: "127.0.0.1:43210",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: loopbackWorld })).not.toThrow();
  });

  it("formats reading display.title as <reader> reading of <outcome> · <outcomeTitle> without head and passes {$case: id} and title from every open-*-reading step", () => {
    const spec = guildInstallation(testConfig());
    const reading = spec.protocols["reading"];
    expect(reading?.display?.title).toBe("{{reader}} reading of {{outcome}} · {{outcomeTitle}}");
    expect(reading?.display?.title).not.toContain("head");
    expect(reading?.display?.fields?.slice(0, 2)).toEqual(["outcome", "outcomeTitle"]);
    expect(reading?.display?.fields).toContain("head");

    const outcome = spec.protocols["outcome"];
    for (const stepName of [
      "open-reviewer-reading",
      "open-verifier-reviewer-readings",
      "open-full-readings",
    ] as const) {
      const s = outcome?.steps.find((st) => st.name === stepName);
      expect(s, stepName).toBeDefined();
      const opens = (s?.then ?? []).filter((eff) => eff.kind === "open-child");
      expect(opens.length, `${stepName} open effects`).toBeGreaterThan(0);
      for (const eff of opens) {
        expect(eff.protocol, stepName).toBe("reading");
        expect(eff.dataMap["outcome"], `${stepName} outcome`).toEqual({ $case: "id" });
        expect(eff.dataMap["outcomeTitle"], `${stepName} outcomeTitle`).toEqual({
          $field: "title",
        });
      }
    }
  });

  it("constrains Built.repo, AlreadyMet.repo, and all four repo-head-* check schemas to sorted unique repos[].id enum with string fallback on zero-project configs", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const multiRepoCfg = testConfig({
      projects: [
        {
          id: projectId("web"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Web checks pass",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("zebra-svc"),
              remote: "git@github.com:acme/zebra.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("alpha-svc"),
              remote: "git@github.com:acme/alpha.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
        {
          id: projectId("ops"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Ops checks pass",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("alpha-svc"),
              remote: "git@github.com:acme/alpha.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("mid-svc"),
              remote: "git@github.com:acme/mid.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    const spec = guildInstallation(multiRepoCfg);
    const expectedRepoIds = ["alpha-svc", "mid-svc", "zebra-svc"];

    const buildResult = spec.schemas["outcome-build-result"];
    expect(buildResult?.kind).toBe("union");
    if (buildResult?.kind === "union") {
      for (const variantName of ["Built", "AlreadyMet"] as const) {
        const variant = buildResult.variants[variantName];
        expect(variant?.kind, variantName).toBe("struct");
        if (variant?.kind === "struct") {
          expect(variant.fields["repo"]?.schema, variantName).toMatchObject({
            kind: "enum",
            values: expectedRepoIds,
            audience: "agent",
          });
        }
      }
    }

    for (const checkSchemaName of [
      "repo-head-check",
      "repo-head-release-check",
      "repo-head-prod-size-check",
      "repo-head-ci-check",
    ] as const) {
      const checkSchema = spec.schemas[checkSchemaName];
      expect(checkSchema?.kind, checkSchemaName).toBe("struct");
      if (checkSchema?.kind === "struct") {
        expect(checkSchema.fields["repo"]?.schema, checkSchemaName).toMatchObject({
          kind: "enum",
          values: expectedRepoIds,
          audience: "agent",
        });
      }
    }

    const outcomeData = spec.schemas["outcome-data"];
    expect(outcomeData?.kind).toBe("struct");
    if (outcomeData?.kind === "struct") {
      expect(outcomeData.fields["repo"]).toEqual({
        optional: true,
        schema: { kind: "string", nonEmpty: true },
      });
    }

    expect(spec.roles["builder"]?.guide).toContain("repos[].id");

    const zeroAdmitted = admitGuildConfig({
      format: "telar-guild.config/1",
      seating: {},
      accounts: [],
      areas: [],
      projects: [],
    });
    expect(Result.isSuccess(zeroAdmitted)).toBe(true);
    if (Result.isFailure(zeroAdmitted)) return;
    const zeroSpec = guildInstallation(zeroAdmitted.success);

    const zeroBuildResult = zeroSpec.schemas["outcome-build-result"];
    expect(zeroBuildResult?.kind).toBe("union");
    if (zeroBuildResult?.kind === "union") {
      for (const variantName of ["Built", "AlreadyMet"] as const) {
        const variant = zeroBuildResult.variants[variantName];
        expect(variant?.kind, variantName).toBe("struct");
        if (variant?.kind === "struct") {
          expect(variant.fields["repo"]?.schema, variantName).toMatchObject({
            kind: "string",
            nonEmpty: true,
            audience: "agent",
          });
        }
      }
    }
    for (const checkSchemaName of [
      "repo-head-check",
      "repo-head-release-check",
      "repo-head-prod-size-check",
      "repo-head-ci-check",
    ] as const) {
      const checkSchema = zeroSpec.schemas[checkSchemaName];
      expect(checkSchema?.kind, checkSchemaName).toBe("struct");
      if (checkSchema?.kind === "struct") {
        expect(checkSchema.fields["repo"]?.schema, checkSchemaName).toMatchObject({
          kind: "string",
          nonEmpty: true,
          audience: "agent",
        });
      }
    }
  });
});
