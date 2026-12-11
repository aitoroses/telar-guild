import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfigInput,
  type GuildConfigInput,
} from "../../config/index.ts";
import type { TelarSpecV1 } from "../index.ts";

export function splitParts(spec: TelarSpecV1): {
  readonly cases: Omit<TelarSpecV1, "roster" | "rules">;
  readonly roster: TelarSpecV1["roster"];
  readonly rules: TelarSpecV1["rules"];
} {
  const { roster, rules, ...casesPart } = spec;
  return { cases: casesPart, roster, rules };
}

export const resultKindIs = (
  kind: string,
): {
  readonly kind: "check";
  readonly check: "guild.compare-string";
  readonly args: {
    readonly left: { readonly $field: "resultKind" };
    readonly op: { readonly $literal: "eq" };
    readonly right: { readonly $literal: string };
  };
} => ({
  kind: "check",
  check: "guild.compare-string",
  args: { left: { $field: "resultKind" }, op: { $literal: "eq" }, right: { $literal: kind } },
});
export const RETIRED_WORDS = ["hub", "notice", "callback", "tell", "wake", "card", "lane"] as const;

export const twoAreaInput = (alphaMax: number): GuildConfigInput =>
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

export function configWithRemote(
  remote: string,
  ci:
    | { readonly _tag: "Checks"; readonly requiredChecks: readonly [string, ...string[]] }
    | { readonly _tag: "NotApplicable"; readonly reason: string },
): GuildConfigInput {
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
