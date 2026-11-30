import * as Schema from "effect/Schema";
import { scenario, type ScenarioBuilder } from "telar/scenario";
import type { JsonObject, JsonValue, TelarSpecV1 as SpecV1 } from "telar/spec";
import { isAdmittedGuildConfig, type AdmittedGuildConfig } from "../../config/index.ts";
import type { GuildRole } from "../../primitives/index.ts";
import {
  guildInstallation,
  type CompiledSpec,
  type JudgmentProtocol,
  type SeatLabelsDecl,
  type TelarSpecV1,
} from "../../protocols/index.ts";
import { StoryId, type ScenarioId } from "./stories.ts";

function toJsonValue(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (Array.isArray(value)) return value.map(toJsonValue);
  if (typeof value === "object") return toJsonObject(value);
  throw new TypeError(`unsupported JSON value of type ${typeof value}`);
}

function toJsonObject(obj: object): JsonObject {
  const out: Record<string, JsonValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = toJsonValue(v);
  }
  return out;
}

export type ScenarioConfigOrigin =
  | {
      readonly kind: "plugin-config";
      readonly config: AdmittedGuildConfig;
      readonly spec: string | TelarSpecV1 | SpecV1;
    }
  | {
      readonly kind: "compiled-from-config";
      readonly config: AdmittedGuildConfig;
      readonly judgments?: readonly JudgmentProtocol[];
      readonly seatLabels?: Readonly<Partial<Record<GuildRole, SeatLabelsDecl>>>;
      readonly spec?: never;
    };

const decStories = Schema.decodeUnknownSync(Schema.NonEmptyArray(StoryId));
const compiledGuildSpecs = new WeakMap<AdmittedGuildConfig, CompiledSpec>();

function compiledSpecForConfig(config: AdmittedGuildConfig): CompiledSpec {
  const cached = compiledGuildSpecs.get(config);
  if (cached !== undefined) return cached;
  const compiled = guildInstallation(config);
  compiledGuildSpecs.set(config, compiled);
  return compiled;
}

export function storyScenario(init: {
  readonly id: ScenarioId;
  readonly title: string;
  readonly stories: readonly [StoryId, ...StoryId[]];
  readonly origin: ScenarioConfigOrigin;
}): ScenarioBuilder {
  const { origin } = init;
  const { config } = origin;
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("storyScenario requires an AdmittedGuildConfig (ADR 0033)");
  }
  const stories = decStories(init.stories);
  if (origin.kind === "plugin-config") {
    return scenario({
      id: init.id,
      title: init.title,
      stories,
      spec: origin.spec,
      config: toJsonObject(config.raw),
    });
  }
  if ("spec" in origin && origin.spec !== undefined) {
    throw new TypeError(
      "compiled-from-config origin derives its spec from config and forbids a separate spec",
    );
  }
  const spec =
    origin.judgments === undefined && origin.seatLabels === undefined
      ? compiledSpecForConfig(config).spec
      : guildInstallation(config, {
          ...(origin.judgments !== undefined ? { judgments: origin.judgments } : {}),
          ...(origin.seatLabels !== undefined ? { seatLabels: origin.seatLabels } : {}),
        }).spec;
  return scenario({
    id: init.id,
    title: init.title,
    stories,
    spec,
  });
}
