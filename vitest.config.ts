import { defineConfig } from "vitest/config";
import type { ViteUserConfig } from "vitest/config";

const SPAWN_HEAVY = "modules/scenarios/tests/grants-effects.test.ts";

const config: ViteUserConfig = defineConfig({
  test: {
    environment: "node",
    globalSetup: ["./modules/scenarios/tests/global-setup.ts"],
    projects: [
      {
        extends: true,
        test: {
          name: "modules",
          include: ["modules/*/tests/**/*.test.ts"],
          exclude: [SPAWN_HEAVY],
        },
      },
      // Runs after the other modules files, alone: its 16 child processes stall for seconds
      // when they compete with the other workers starting up on a 2-CPU CI runner.
      {
        extends: true,
        test: { name: "modules-spawning", include: [SPAWN_HEAVY], sequence: { groupOrder: 1 } },
      },
      { extends: true, test: { name: "repo", include: ["tests/**/*.test.ts"] } },
    ],
  },
});

export default config;
