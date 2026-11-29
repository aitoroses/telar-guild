import { admitGuildConfigFile } from "../modules/config/index.ts";
import { guildInstallation } from "../modules/protocols/index.ts";

const USAGE = "usage: node scripts/guild.ts spec --config <file>";

function main(argv: readonly string[]): number {
  const [command, flag, file] = argv;
  if (command !== "spec" || flag !== "--config" || file === undefined || argv.length !== 3) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  try {
    process.stdout.write(`${guildInstallation(admitGuildConfigFile(file)).canonical}\n`);
    return 0;
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
