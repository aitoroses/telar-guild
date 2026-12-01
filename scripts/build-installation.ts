import { rolldown } from "rolldown";
import { renderInstallationDeclarations } from "./render-declarations.ts";

export const REBUILD_INSTALLATION_CMD: string = "bash scripts/build-installation.sh";

export async function renderInstallationModule(): Promise<string> {
  const bundle = await rolldown({
    input: "installation/entry.ts",
    platform: "neutral",
    treeshake: {
      moduleSideEffects: false,
    },
    onwarn(warning, defaultHandler) {
      if (warning.code === "UNRESOLVED_IMPORT" && warning.exporter?.startsWith("node:") === true) {
        return;
      }
      defaultHandler(warning);
    },
  });
  try {
    const { output } = await bundle.generate({ format: "esm", minify: true });
    const chunk = output[0];
    if (chunk === undefined || chunk.type !== "chunk") {
      throw new Error("rolldown produced no ESM chunk for installation/entry.ts");
    }
    if (/(?:^|[;\n])\s*import\b/.test(chunk.code)) {
      throw new Error("installation bundle must be self-contained for QuickJS (contains import)");
    }
    return chunk.code;
  } finally {
    await bundle.close();
  }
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
