import { defineConfig } from "vitest/config";
import type { ViteUserConfig } from "vitest/config";

const config: ViteUserConfig = defineConfig({
  test: {
    environment: "node",
    globalSetup: ["./modules/scenarios/tests/global-setup.ts"],
    projects: [
      { extends: true, test: { name: "modules", include: ["modules/*/tests/**/*.test.ts"] } },
      { extends: true, test: { name: "repo", include: ["tests/**/*.test.ts"] } },
    ],
  },
});

export default config;
