import { renderRunnersReference } from "../modules/world/index.ts";

export const REBUILD_RUNNERS_DOC_CMD: string = "bash scripts/build-runners-doc.sh";

const entry = process.argv[1]?.replaceAll("\\", "/");
if (
  entry !== undefined &&
  (entry === "scripts/build-runners-doc.ts" || entry.endsWith("/scripts/build-runners-doc.ts"))
) {
  process.stdout.write(renderRunnersReference());
}
