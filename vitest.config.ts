import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import type { ViteUserConfig } from "vitest/config";
import { HalfTimeoutReporter } from "./lint/vitest-half-timeout.ts";

// Each worker also runs Telar, Git and runtimes. Only cap larger Macs where even
// the watch default (half the available cores) is at least this large.
const maxMacWorkers = 6;
const limitWorkers = process.platform === "darwin" && availableParallelism() >= 2 * maxMacWorkers;

const config: ViteUserConfig = defineConfig({
  test: {
    environment: "node",
    ...(limitWorkers ? { maxWorkers: maxMacWorkers } : {}),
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
