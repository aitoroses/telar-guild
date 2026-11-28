import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import { admitGuildConfig, testConfigInput } from "../../../../modules/config/index.ts";
import {
  TRACER_SPEC_REL,
  buildTracerScenarios,
  configScenarioPack,
  tracerCompiledSpec,
} from "../../../../modules/scenarios/index.ts";

const [outDir, configPath] = process.argv.slice(2);
if (outDir === undefined) throw new Error("usage: gen.ts <outDir> [team-config.json]");

const coreDir = path.join(outDir, "core");
mkdirSync(coreDir, { recursive: true });
writeFileSync(path.resolve(coreDir, TRACER_SPEC_REL), `${tracerCompiledSpec().canonical}\n`);
for (const item of buildTracerScenarios()) {
  writeFileSync(path.join(coreDir, item.fileName), `${JSON.stringify(item.scenario, null, 2)}\n`);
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
