import { describe, expect, it } from "vitest";
import {
  accountId,
  areaId,
  projectId,
  resolveRoutingRule,
  routeSpecificity,
  type RoutingRule,
} from "../index.ts";

describe("routing specificity and deterministic rule resolution", () => {
  it("computes power-of-2 bit weights project (+8) > area (+4) > topicKind (+2) > role (+1)", () => {
    expect(routeSpecificity({})).toBe(0);
    expect(routeSpecificity({ role: "architect" })).toBe(1);
    expect(routeSpecificity({ topicKind: "subject" })).toBe(2);
    expect(routeSpecificity({ topicKind: "subject", role: "topic" })).toBe(3);
    expect(routeSpecificity({ area: areaId("core") })).toBe(4);
    expect(routeSpecificity({ area: areaId("core"), role: "architect" })).toBe(5);
    expect(routeSpecificity({ project: projectId("demo-app") })).toBe(8);
    expect(routeSpecificity({ project: projectId("demo-app"), role: "architect" })).toBe(9);
    expect(
      routeSpecificity({
        area: areaId("core"),
        project: projectId("demo-app"),
        topicKind: "ritual",
        role: "architect",
      }),
    ).toBe(15);
  });

  it("orders project+role > area+role > topicKind+role > role > default independently of rule order", () => {
    const defaultRule: RoutingRule = {
      match: {},
      prefer: { account: accountId("acct-default") },
    };
    const roleRule: RoutingRule = {
      match: { role: "architect" },
      prefer: { account: accountId("acct-role") },
    };
    const topicKindRoleRule: RoutingRule = {
      match: { topicKind: "subject", role: "architect" },
      prefer: { account: accountId("acct-topic-role") },
    };
    const areaRoleRule: RoutingRule = {
      match: { area: areaId("core"), role: "architect" },
      prefer: { account: accountId("acct-area-role") },
    };
    const projectRoleRule: RoutingRule = {
      match: { project: projectId("demo-app"), role: "architect" },
      prefer: { account: accountId("acct-project-role") },
    };

    const all = [defaultRule, roleRule, topicKindRoleRule, areaRoleRule, projectRoleRule];
    const reversed = all.toReversed();
    const interleaved = [topicKindRoleRule, defaultRule, projectRoleRule, roleRule, areaRoleRule];

    const fullCtx = {
      area: "core",
      project: "demo-app",
      topicKind: "subject",
      role: "architect",
    } as const;

    for (const rules of [all, reversed, interleaved]) {
      expect(resolveRoutingRule(rules, fullCtx)?.prefer.account).toBe("acct-project-role");
      expect(
        resolveRoutingRule(rules, { area: "core", topicKind: "subject", role: "architect" })?.prefer
          .account,
      ).toBe("acct-area-role");
      expect(
        resolveRoutingRule(rules, { area: "other", topicKind: "subject", role: "architect" })
          ?.prefer.account,
      ).toBe("acct-topic-role");
      expect(
        resolveRoutingRule(rules, { area: "other", topicKind: "ritual", role: "architect" })?.prefer
          .account,
      ).toBe("acct-role");
      expect(
        resolveRoutingRule(rules, { area: "other", topicKind: "ritual", role: "builder" })?.prefer
          .account,
      ).toBe("acct-default");
    }
  });

  it("ranks project (+8) above area+topicKind+role (+7) and returns undefined when nothing matches", () => {
    const projectOnly: RoutingRule = {
      match: { project: projectId("demo-app") },
      prefer: { account: accountId("acct-project") },
    };
    const areaTopicRole: RoutingRule = {
      match: { area: areaId("core"), topicKind: "person", role: "lead" },
      prefer: { account: accountId("acct-atr") },
    };
    expect(
      resolveRoutingRule([areaTopicRole, projectOnly], {
        area: "core",
        project: "demo-app",
        topicKind: "person",
        role: "lead",
      })?.prefer.account,
    ).toBe("acct-project");

    expect(resolveRoutingRule([projectOnly], { area: "core", role: "lead" })).toBeUndefined();
    expect(resolveRoutingRule([], { role: "lead" })).toBeUndefined();
    expect(resolveRoutingRule(undefined, { role: "lead" })).toBeUndefined();
  });

  it("matches a size-bounded rule only when estimatedLines is known and at most the bound", () => {
    const big: RoutingRule = {
      match: { role: "builder" },
      prefer: { account: accountId("opus-acct") },
    };
    const small: RoutingRule = {
      match: { role: "builder", maxEstimatedLines: 150 },
      prefer: { account: accountId("sonnet-acct") },
    };
    for (const rules of [
      [big, small],
      [small, big],
    ]) {
      const pick = (estimatedLines: number | undefined) =>
        resolveRoutingRule(rules, { role: "builder", estimatedLines })?.prefer.account;
      expect(pick(150)).toBe("sonnet-acct");
      expect(pick(151)).toBe("opus-acct");
      expect(pick(0)).toBe("sonnet-acct");
      expect(pick(undefined)).toBe("opus-acct");
    }
  });

  it("prefers the smallest matching bound and keeps project scope above size, whatever the rule order", () => {
    const tier150: RoutingRule = {
      match: { role: "builder", maxEstimatedLines: 150 },
      prefer: { account: accountId("acct-150") },
    };
    const tier400: RoutingRule = {
      match: { role: "builder", maxEstimatedLines: 400 },
      prefer: { account: accountId("acct-400") },
    };
    const project: RoutingRule = {
      match: { role: "builder", project: projectId("demo-app") },
      prefer: { account: accountId("acct-project") },
    };
    for (const rules of [
      [tier150, tier400],
      [tier400, tier150],
    ]) {
      expect(
        resolveRoutingRule(rules, { role: "builder", estimatedLines: 120 })?.prefer.account,
      ).toBe("acct-150");
      expect(
        resolveRoutingRule(rules, { role: "builder", estimatedLines: 300 })?.prefer.account,
      ).toBe("acct-400");
      expect(
        resolveRoutingRule([...rules, project], {
          role: "builder",
          project: "demo-app",
          estimatedLines: 10,
        })?.prefer.account,
      ).toBe("acct-project");
    }
  });
});
