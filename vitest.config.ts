import { defineConfig } from "vitest/config";
import type { ViteUserConfig } from "vitest/config";

const config: ViteUserConfig = defineConfig({
  test: {
    environment: "node",
    include: ["modules/*/tests/**/*.test.ts", "tests/**/*.test.ts"],
  },
});

export default config;
