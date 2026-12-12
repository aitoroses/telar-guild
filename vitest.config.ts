import { defineConfig } from "vitest/config";
import type { ViteUserConfig } from "vitest/config";
import { HalfTimeoutReporter } from "./lint/vitest-half-timeout.ts";

const config: ViteUserConfig = defineConfig({
  test: {
    environment: "node",
    testTimeout: 12_000,
    reporters: ["default", new HalfTimeoutReporter()],
    globalSetup: ["./modules/scenarios/tests/global-setup.ts"],
    projects: [
      { extends: true, test: { name: "modules", include: ["modules/*/tests/**/*.test.ts"] } },
      {
        extends: true,
        test: {
          name: "repo",
          include: ["tests/**/*.test.ts"],
          globalSetup: [
            "./modules/scenarios/tests/global-setup.ts",
            "./tests/lib/host-global-setup.ts",
          ],
        },
      },
    ],
  },
});

export default config;
