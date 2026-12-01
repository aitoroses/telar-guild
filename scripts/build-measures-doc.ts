import { renderMeasuresReference } from "../modules/queries/index.ts";

export const REBUILD_MEASURES_DOC_CMD: string = "bash scripts/build-measures-doc.sh";

const entry = process.argv[1]?.replaceAll("\\", "/");
if (
  entry !== undefined &&
  (entry === "scripts/build-measures-doc.ts" || entry.endsWith("/scripts/build-measures-doc.ts"))
) {
  process.stdout.write(renderMeasuresReference());
}
