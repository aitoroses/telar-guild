import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
} from "../../config/index.ts";
import { REPOSITORY_RULE } from "../../primitives/index.ts";
import { guildInstallation } from "../index.ts";

import { resultKindIs, twoAreaInput } from "./guild-spec-fixtures.ts";

describe("guildInstallation guides, splits, CI recovery, and escalation", () => {
  it("shows previous grants before escalation and explains each guarded resolution", () => {
    const spec = guildInstallation(testConfig({}));
    const steps = spec.protocols["outcome"]?.steps ?? [];
    const step = (name: string) => steps.find((s) => s.name === name);
    for (const role of ["lead", "chief-of-staff"]) {
      expect(spec.roles[role]?.brief).toHaveProperty(
        "outcome.fields",
        expect.arrayContaining(["extraReopenUsed", "interruptedRound", "waiverUsed"]),
      );
    }
    expect(spec.roles["chief-of-staff"]?.brief).toHaveProperty("escalation.sections.1", {
      view: "delivery-reviews",
      limit: 3,
      args: { case: "$parent" },
      show: ["attempts", "rounds", "extraReopenUsed", "interruptedRound"],
    });
    expect(step("loop-escalation")?.guide).toContain("{{extraReopenUsed}}");
    expect(step("loop-escalation")?.guide).toContain("{{interruptedRound}}");
    for (const [action, field] of [
      ["grant-extra-reopen", "extraReopenUsed"],
      ["grant-extra-design-reopen", "extraDesignReopenUsed"],
      ["grant-extra-ci-retry", "extraCiRetryUsed"],
      ["grant-extra-stack-reconcile", "extraStackReconcileUsed"],
      ["accept-with-waiver", "waiverUsed"],
      ["accept-with-waiver", "interruptedRound"],
    ] as const) {
      const condition = step(action)?.needs.find((need) =>
        need.guide?.includes("{{" + field + "}}"),
      );
      expect(condition, action).toMatchObject({ kind: "check", args: { left: { $field: field } } });
    }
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
        roles: ["chief-of-staff"],
        shape: "area-answer",
        variants: ["OpenTopic"],
      },
    ]);

    const multiSpec = guildInstallation(testConfig(twoAreaInput(50)));
    const multiOpenTopic = multiSpec.protocols["area"]?.steps.find((s) => s.name === "open-topic");
    expect(multiOpenTopic?.needs).toEqual([
      {
        kind: "answer",
        roles: ["area", "chief-of-staff"],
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
    expect(builderGuide).toContain(
      "Before running the full checks and again before answering Built",
    );
    expect(builderGuide).toContain("telar read");
    expect(builderGuide).toContain("verify any proposed fix");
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
    const reply = {
      protocol: "consult",
      state: "answered",
      parentField: "consultAsk",
      childField: "ask",
      recipientField: "askerSeat",
      field: "answers",
    };
    for (const role of ["verifier", "reviewer"]) {
      expect(spec.roles[role]?.view).toBe("blind");
      expect(spec.roles[role]?.brief).toHaveProperty("reading.childReply", reply);
      expect(spec.roles[role]?.guide).toContain("childReply in telar show --full --json");
    }
    expect(spec.roles["verifier"]?.brief).toHaveProperty("outcome.childReply", reply);
    expect(spec.roles["reviewer"]?.brief).not.toHaveProperty("outcome.childReply");
    expect(spec.roles["builder"]?.brief).not.toHaveProperty("outcome.childReply");
    const skill = readFileSync(
      path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md"),
      "utf8",
    );
    expect(skill).toContain("never a provider dialog");
    expect(skill).toContain("`priorFindings`");
  });

  it("ends each worker guide with the repository rule and gives no other role or the skill a second copy", () => {
    const spec = guildInstallation(testConfig());
    for (const [name, role] of Object.entries(spec.roles)) {
      const worker = ["builder", "verifier", "reviewer", "architect"].includes(name);
      expect(role.guide?.endsWith(`\n\n${REPOSITORY_RULE}`) ?? false, name).toBe(worker);
      expect(role.guide?.split(REPOSITORY_RULE).length ?? 1, name).toBe(worker ? 2 : 1);
    }
    const proofCheck = JSON.stringify(spec.schemas);
    expect(proofCheck).toContain("Use the running seat's assigned storage");
    expect(proofCheck).toContain("never hard-code a seat path");
    expect(proofCheck).not.toContain("a Cargo build keeps");
    const skill = readFileSync(
      path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md"),
      "utf8",
    );
    expect(skill).toContain("## Repository instructions");
    expect(skill).not.toContain("cargo metadata");
    expect(skill).toContain("never compiler output");
  });

  it("guides reviewers not to reopen verbatim move PRs solely for exceeding the default diff-size cap", () => {
    const spec = guildInstallation(testConfig());
    const reviewerGuide = spec.roles["reviewer"]?.guide;
    expect(reviewerGuide).toContain('changeKind: "move"');
    expect(reviewerGuide).toContain("Line counts are advisory");
    expect(reviewerGuide).not.toContain("result-sizing");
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

  it("enforces bounded 1-level splits, advisory measurements, proof parity, selective recheck, and noOpenEscalation", () => {
    const spec = guildInstallation(testConfig());
    const outcome = spec.protocols["outcome"];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;

    expect(outcome.engineManagedFields?.["approvedDesignSize"]).toBeUndefined();
    expect(outcome.engineManagedFields?.["outcomeTier"]).toEqual({
      default: "root",
      allowFromParentEffect: true,
    });
    expect(outcome.engineManagedFields?.["readingScope"]).toEqual({
      default: "full",
      allowFromParentEffect: false,
    });

    expect(spec.protocols["design-size"]).toBeUndefined();
    expect(spec.checks["result.diff"]?.advisory).toBe(true);
    expect(spec.checks["result.prod-size"]?.advisory).not.toBe(true);
    const splitFirstPart = outcome.steps.find((s) => s.name === "split-first-part");
    const splitOpenEffect = splitFirstPart?.then.find(
      (eff) => eff.kind === "open-child" && eff.protocol === "outcome",
    );
    expect(splitOpenEffect).toMatchObject({
      kind: "open-child",
      protocol: "outcome",
      dataMap: { outcomeTier: { $literal: "part" } },
    });
    expect(splitFirstPart?.guide).toContain("independently verifiable");

    const proveBeforeBuild = outcome.steps.find((s) => s.name === "prove-before-build");
    expect(proveBeforeBuild?.needs).toContainEqual({
      kind: "any",
      of: [
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "changeKind" },
            op: { $literal: "eq" },
            right: { $literal: "new-shape" },
          },
        },
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "reviewRedesign" },
            op: { $literal: "ne" },
            right: { $literal: "none" },
          },
        },
      ],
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

    const resultSizedSteps = outcome.steps.filter((s) => s.from === "submitted").map((s) => s.name);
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

    expect(outcome.withdraw?.roles).toEqual(["chief-of-staff"]);
    expect(outcome.withdraw?.states).toHaveLength(13);
    expect(outcome.withdraw?.states).not.toContain("merge-requested");
    expect(outcome.withdraw?.states).not.toContain("escalated");
    expect(outcome.withdraw?.states).not.toContain("parts-open");
    expect(outcome.withdraw?.then).toContainEqual(
      expect.objectContaining({
        kind: "call-action",
        action: "guild/action/github-close-outcome-prs/1",
      }),
    );
    const reply = spec.protocols["conversation"]?.steps.find((s) => s.name === "begin-close");
    expect(reply?.guide?.slice(0, 120)).toContain("Label totals by case ID.");
    expect(reply?.guide?.slice(0, 120)).toContain("itemized by role");
    const escalationProto = spec.protocols["escalation"];
    const close = escalationProto?.steps.find((s) => s.name === "begin-close");
    expect(outcome.withdraw?.states).toContain("shaped");
    expect(close?.guide?.slice(0, 120)).toContain("telar withdraw");
    expect(close?.guide?.slice(0, 120)).toContain("CloseRequest");
    expect(spec.roles["chief-of-staff"]?.guide).toContain("CloseRequest leaves the outcome open");
    const escOrderStep = escalationProto?.steps.find((s) => s.name === "order-outcome");
    expect(escOrderStep?.then).toContainEqual(
      expect.objectContaining({
        kind: "open-child",
        protocol: "outcome",
        under: "conversation",
      }),
    );

    expect(spec.roles["architect"]?.guide).toContain("never require a split");
    expect(spec.roles["lead"]?.guide).toContain("independently verifiable results");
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
      "grant-extra-stack-reconcile",
    ]);
    for (const s of resSteps) {
      const ansNeed = s.needs.find((n) => n.kind === "answer");
      expect(ansNeed, s.name).toMatchObject({
        kind: "answer",
        roles: ["chief-of-staff"],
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
        "GrantExtraStackReconcile",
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
      ["main-green-no-code", "main-checking"],
      ["released", "release-waiting"],
      ["released-stacked", "release-waiting"],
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

  it("keeps verifier commands faithful to the order and the assigned environment", () => {
    const guide = guildInstallation(testConfig()).roles["verifier"]?.guide;
    const skill = readFileSync(
      path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md"),
      "utf8",
    );
    for (const text of [guide, skill.split("### verifier")[1]?.split("### ")[0]]) {
      expect(text).toContain("task definitions on the base revision");
      expect(text).toContain("Preserve the assigned environment");
      expect(text).toContain("empty selection");
      expect(text).toContain("exit status before shortening output");
      expect(text).toContain("skipped required cases");
    }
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
});
