import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
import type { ViteUserConfig } from "vitest/config";
import { HalfTimeoutReporter } from "./lint/vitest-half-timeout.ts";

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

function readSeatWorkers(): number | undefined {
  const fromEnv = parsePositiveInt(process.env["TELAR_SEAT_WORKERS"]);
  if (fromEnv !== undefined) return fromEnv;
  try {
    const text = readFileSync(resolve(import.meta.dirname, "..", ".telar-seat.env"), "utf8");
    const match = /^\s*(?:export\s+)?TELAR_SEAT_WORKERS\s*=\s*"?(\d+)"?\s*$/m.exec(text);
    return parsePositiveInt(match?.[1]);
  } catch {
    return undefined;
  }
}

const seatWorkers = readSeatWorkers();

const config: ViteUserConfig = defineConfig({
  test: {
    environment: "node",
    testTimeout: 12_000,
    ...(seatWorkers !== undefined ? { maxWorkers: seatWorkers } : {}),
    reporters: ["default", new HalfTimeoutReporter()],
    globalSetup: ["./modules/scenarios/tests/global-setup.ts"],
    projects: [
      { extends: true, test: { name: "modules", include: ["modules/*/tests/**/*.test.ts"] } },
      { extends: true, test: { name: "repo", include: ["tests/**/*.test.ts"] } },
    ],
  },
});

export default config;
