import { buildModule } from "telar/build";
import { renderInstallationDeclarations } from "./render-declarations.ts";

export const REBUILD_INSTALLATION_CMD: string = "bash scripts/build-installation.sh";

export async function renderInstallationModule(): Promise<string> {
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
