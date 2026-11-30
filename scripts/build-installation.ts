import * as Result from "effect/Result";
import { rolldown } from "rolldown";
import { admitGuildConfig } from "../modules/config/index.ts";
import { canonicalJcs } from "../modules/primitives/index.ts";
import { guildInstallation } from "../modules/protocols/index.ts";

export const REBUILD_INSTALLATION_CMD: string = "bash scripts/build-installation.sh";

const VIRTUAL_SPEC_ID = "virtual:guild-spec";

export async function renderInstallationModule(): Promise<string> {
  const admitted = admitGuildConfig({
    format: "telar-guild.config/1",
    seating: {},
    accounts: [],
    areas: [],
    projects: [],
  });
  if (Result.isFailure(admitted)) {
    throw new Error(`default guild config failed admission: ${JSON.stringify(admitted.failure)}`);
  }
  const compiled = guildInstallation(admitted.success);
  const specSource = `export const guildSpec = JSON.parse(${JSON.stringify(canonicalJcs(compiled))});\n`;

  const bundle = await rolldown({
    input: "installation/entry.ts",
    platform: "neutral",
    treeshake: {
      moduleSideEffects: (id) => !id.startsWith("node:"),
    },
    onwarn(warning, defaultHandler) {
      if (warning.code === "UNRESOLVED_IMPORT" && warning.exporter?.startsWith("node:") === true) {
        return;
      }
      defaultHandler(warning);
    },
    plugins: [
      {
        name: "guild-spec",
        resolveId(id) {
          return id === VIRTUAL_SPEC_ID ? id : null;
        },
        load(id) {
          return id === VIRTUAL_SPEC_ID ? specSource : null;
        },
      },
    ],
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
  process.stdout.write(await renderInstallationModule());
}
