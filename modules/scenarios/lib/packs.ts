import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { buildAckScenarios } from "./acks-pack.ts";
import { buildConfigAdmissionScenarios } from "./config-admission-pack.ts";
import { buildConfigScenarios } from "./config-pack.ts";
import { buildJudgmentConfigScenarios } from "./judgments-config-pack.ts";
import { buildJudgmentOverrideScenarios } from "./judgments-override-pack.ts";
import { buildJudgmentScenarios } from "./judgments-pack.ts";
import { buildMessagesScenarios } from "./messages-pack.ts";
import { buildOutcomeCloseScenarios } from "./outcome-close-pack.ts";
import { buildOutcomeScenarios } from "./outcome-pack.ts";
import { buildOutcomeSplitScenarios } from "./outcome-split-pack.ts";
import { buildPilotScenarios } from "./pilot-pack.ts";
import type { Partition } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { buildTracerScenarios } from "./tracer-pack.ts";

export type { NamedScenarioFile };

export interface GeneratedScenarioPack {
  readonly name: string;
  readonly file: string;
  readonly partition: Partition;
  readonly build: () => readonly NamedScenarioFile[];
}

export const GENERATED_SCENARIO_PACKS: readonly GeneratedScenarioPack[] = Object.freeze([
  {
    name: "tracer",
    file: "tracer-pack.ts",
    partition: "core",
    build: buildTracerScenarios,
  },
  {
    name: "messages",
    file: "messages-pack.ts",
    partition: "core",
    build: buildMessagesScenarios,
  },
  {
    name: "judgments",
    file: "judgments-pack.ts",
    partition: "core",
    build: buildJudgmentScenarios,
  },
  {
    name: "judgments-override",
    file: "judgments-override-pack.ts",
    partition: "core",
    build: buildJudgmentOverrideScenarios,
  },
  {
    name: "judgments-config",
    file: "judgments-config-pack.ts",
    partition: "config",
    build: buildJudgmentConfigScenarios,
  },
  {
    name: "outcome",
    file: "outcome-pack.ts",
    partition: "core",
    build: buildOutcomeScenarios,
  },
  {
    name: "outcome-close",
    file: "outcome-close-pack.ts",
    partition: "core",
    build: buildOutcomeCloseScenarios,
  },
  {
    name: "outcome-split",
    file: "outcome-split-pack.ts",
    partition: "core",
    build: buildOutcomeSplitScenarios,
  },
  {
    name: "acks",
    file: "acks-pack.ts",
    partition: "core",
    build: buildAckScenarios,
  },
  {
    name: "config",
    file: "config-pack.ts",
    partition: "config",
    build: buildConfigScenarios,
  },
  {
    name: "pilot",
    file: "pilot-pack.ts",
    partition: "core",
    build: buildPilotScenarios,
  },
  {
    name: "config-admission",
    file: "config-admission-pack.ts",
    partition: "config",
    build: buildConfigAdmissionScenarios,
  },
]);

const NON_SUITE_SCENARIO_FILES: ReadonlySet<string> = new Set([
  "builder.ts",
  "generators.ts",
  "packs.ts",
  "templates.ts",
  "trail-runner.ts",
]);

const RELATIVE_IMPORT_RE = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["']\.\/([^"']+\.ts)["']/g;
const SCENARIO_PACK_MARKER_RE =
  /\b(?:NamedScenarioFile|GeneratedScenarioPack)\b|\b(?:scenario|storyScenario)\s*\(/;

export function findUnwiredScenarioPacks(
  libDir: string,
  packs: readonly GeneratedScenarioPack[] = GENERATED_SCENARIO_PACKS,
): readonly string[] {
  const reachable = new Set<string>();
  const queue: string[] = [];

  for (const pack of packs) {
    const fullPath = path.join(libDir, pack.file);
    if (!existsSync(fullPath)) {
      throw new Error(`Registered scenario pack ${pack.name} points to missing file ${pack.file}`);
    }
    if (!reachable.has(pack.file)) {
      reachable.add(pack.file);
      queue.push(pack.file);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (current === undefined) break;
    const source = readFileSync(path.join(libDir, current), "utf8");
    for (const match of source.matchAll(RELATIVE_IMPORT_RE)) {
      const target = match[1];
      if (target === undefined) continue;
      const targetPath = path.join(libDir, target);
      if (!reachable.has(target) && existsSync(targetPath)) {
        reachable.add(target);
        queue.push(target);
      }
    }
  }

  const unwired: string[] = [];
  const entries = readdirSync(libDir)
    .filter((name) => name.endsWith(".ts"))
    .toSorted();

  for (const name of entries) {
    if (reachable.has(name) || NON_SUITE_SCENARIO_FILES.has(name)) continue;
    const source = readFileSync(path.join(libDir, name), "utf8");
    if (name.endsWith("-pack.ts") || SCENARIO_PACK_MARKER_RE.test(source)) {
      unwired.push(name);
    }
  }

  return unwired;
}
