import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import { admitGuildConfig, testConfigInput } from "../../../../modules/config/index.ts";
import {
  GENERATED_SCENARIO_PACKS,
  configScenarioPack,
} from "../../../../modules/scenarios/index.ts";

const [outDir, configPath] = process.argv.slice(2);
if (outDir === undefined) throw new Error("usage: gen.ts <outDir> [team-config.json]");

const seenFiles = new Set<string>();
const seenIds = new Set<string>();
for (const pack of GENERATED_SCENARIO_PACKS) {
  for (const item of pack.build()) {
    if (seenFiles.has(item.fileName)) {
      throw new Error(`Generated scenario pack ${pack.name} duplicates fileName ${item.fileName}`);
    }
    if (seenIds.has(item.scenario.id)) {
      throw new Error(
        `Generated scenario pack ${pack.name} duplicates scenario id ${item.scenario.id}`,
      );
    }
    seenFiles.add(item.fileName);
    seenIds.add(item.scenario.id);
    const dir = path.join(outDir, item.partition ?? pack.partition);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, item.fileName), `${JSON.stringify(item.scenario, null, 2)}\n`);
  }
}

const raw: unknown =
  configPath === undefined ? testConfigInput() : JSON.parse(readFileSync(configPath, "utf8"));
const admitted = admitGuildConfig(raw);
if (Result.isFailure(admitted)) {
  process.stdout.write(`admitGuildConfig: ${admitted.failure.length} error(s)\n`);
  for (const e of admitted.failure) {
    process.stdout.write(`  ${e.stage} ${e.path.join(".")} ${e.code}: ${e.fix}\n`);
  }
} else {
  process.stdout.write("admitGuildConfig: admitted\n");
}
const configDir = path.join(outDir, "config");
mkdirSync(configDir, { recursive: true });
for (const s of configScenarioPack(raw)) {
  const file = path.join(configDir, `${s.id.replaceAll("/", "-")}.scenario.json`);
  writeFileSync(file, `${JSON.stringify(s, null, 2)}\n`);
}
process.stdout.write(`wrote ${outDir}\n`);
