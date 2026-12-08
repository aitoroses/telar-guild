import { buildModule } from "telar/build";
import { testConfig } from "../modules/config/index.ts";
import { guildInstallation } from "../modules/protocols/index.ts";
import { renderInstallationDeclarations } from "./render-declarations.ts";

export const REBUILD_INSTALLATION_CMD: string = "bash scripts/build-installation.sh";

/** A protocol guildInstallation refuses, such as a step answered outside its turn (ADR 0103), never bundles. */
export async function renderInstallationModule(): Promise<string> {
  guildInstallation(testConfig());
  guildInstallation(testConfig({ federation: true }));
  return buildModule("installation/entry.ts");
}

const entry = process.argv[1]?.replaceAll("\\", "/");
if (
  entry !== undefined &&
  (entry === "scripts/build-installation.ts" || entry.endsWith("/scripts/build-installation.ts"))
) {
  process.stdout.write(
    process.argv[2] === "declarations"
      ? renderInstallationDeclarations()
      : await renderInstallationModule(),
  );
}
