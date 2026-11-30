import { readFileSync } from "node:fs";
import * as Result from "effect/Result";
import { admitGuildConfig, testConfigInput } from "../../../../modules/config/index.ts";

const [configPath] = process.argv.slice(2);
const raw: unknown =
  configPath === undefined ? testConfigInput() : JSON.parse(readFileSync(configPath, "utf8"));
const admitted = admitGuildConfig(raw);
if (Result.isFailure(admitted)) {
  process.stdout.write(`admitGuildConfig: ${admitted.failure.length} error(s)\n`);
  for (const e of admitted.failure) {
    process.stdout.write(`  ${e.stage} ${e.path.join(".")} ${e.code}: ${e.fix}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write("admitGuildConfig: admitted\n");
}
