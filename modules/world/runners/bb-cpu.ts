import type { ProcessGrantDecl, RunnerSeatRef, ShowSeat, WorldPowers } from "telar/spec";

export const HOST_CPU_PROBE_GRANT: ProcessGrantDecl = Object.freeze({
  executable: "getconf",
  args: Object.freeze(["_NPROCESSORS_ONLN"] as const),
});

export const DEFAULT_HOST_CORES = 4;
export const SEAT_NICE_INCREMENT = 10;

export const BUILD_SEAT_ROLES: ReadonlySet<string> = new Set(["builder", "verifier"]);

export interface SeatCpuBudget {
  readonly workers: number;
  readonly nice: number;
  readonly env: Readonly<Record<string, string>>;
}

function parsePositiveInt(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

/** Reads online host CPU count via `getconf _NPROCESSORS_ONLN`, failing soft to `DEFAULT_HOST_CORES`. */
export function detectHostCores(powers: Pick<WorldPowers, "process">): number {
  try {
    const out = powers.process({
      executable: "getconf",
      args: ["_NPROCESSORS_ONLN"],
    });
    if (out.exitCode !== 0) return DEFAULT_HOST_CORES;
    return parsePositiveInt(out.stdout) ?? DEFAULT_HOST_CORES;
  } catch {
    return DEFAULT_HOST_CORES;
  }
}

/**
 * Divides host cores across active build seats (`builder` / `verifier`) while reserving headroom
 * for the host, bb, and the OS, with a minimum divisor of 2 and a minimum floor of 2 workers.
 */
export function computeSeatCpuBudget(
  hostCores: number,
  seats: readonly Pick<ShowSeat, "id" | "role" | "phase">[],
  currentSeat: Pick<RunnerSeatRef, "seat" | "role">,
): SeatCpuBudget {
  const cores = Number.isInteger(hostCores) && hostCores > 0 ? hostCores : DEFAULT_HOST_CORES;
  const activeBuildSeatIds = new Set<string>();
  for (const seat of seats) {
    if (seat.phase === "active" && BUILD_SEAT_ROLES.has(seat.role)) {
      activeBuildSeatIds.add(seat.id);
    }
  }
  if (BUILD_SEAT_ROLES.has(currentSeat.role)) {
    activeBuildSeatIds.add(currentSeat.seat);
  }
  const usable = Math.max(2, cores - Math.max(2, Math.floor(cores / 4)));
  const divisor = Math.max(2, activeBuildSeatIds.size);
  const workers = Math.max(2, Math.floor(usable / divisor));
  const w = String(workers);
  const nice = SEAT_NICE_INCREMENT;
  const n = String(nice);
  return Object.freeze({
    workers,
    nice,
    env: Object.freeze({
      TELAR_EXPLORE_WORKERS: w,
      CARGO_BUILD_JOBS: w,
      RUST_TEST_THREADS: w,
      NEXTEST_TEST_THREADS: w,
      RAYON_NUM_THREADS: w,
      TELAR_SEAT_WORKERS: w,
      TELAR_NICE: n,
    }),
  });
}

/** Renders per-seat Cargo config merged above `roots/workspaces/.cargo/config.toml`. */
export function renderSeatCargoConfig(budget: SeatCpuBudget): string {
  const w = String(budget.workers);
  const n = String(budget.nice);
  return [
    "[build]",
    `jobs = ${w}`,
    'rustc-wrapper = "nice"',
    "",
    "[target.'cfg(all())']",
    `runner = ["nice", "-n", "${n}"]`,
    "",
    "[env]",
    `TELAR_EXPLORE_WORKERS = "${w}"`,
    `CARGO_BUILD_JOBS = "${w}"`,
    `RUST_TEST_THREADS = "${w}"`,
    `NEXTEST_TEST_THREADS = "${w}"`,
    `RAYON_NUM_THREADS = "${w}"`,
    "",
  ].join("\n");
}

/** Renders POSIX shell exports for non-Cargo seat tools and scripts. */
export function renderSeatEnvFile(budget: SeatCpuBudget): string {
  return `${Object.entries(budget.env)
    .map(([key, value]) => `export ${key}=${value}`)
    .join("\n")}\n`;
}

const seatCargoConfigPath = (seatId: string): string => `${seatId}/.cargo/config.toml`;
const seatEnvFilePath = (seatId: string): string => `${seatId}/.telar-seat.env`;

/** Idempotently writes `<seat>/.cargo/config.toml` and `<seat>/.telar-seat.env` under `workspaces`. */
export function materializeSeatCpuBudget(
  seat: RunnerSeatRef,
  powers: Pick<WorldPowers, "files" | "process" | "read">,
): SeatCpuBudget {
  const hostCores = detectHostCores(powers);
  const budget = computeSeatCpuBudget(hostCores, powers.read.seats(), seat);
  const cargoPath = seatCargoConfigPath(seat.seat);
  const cargoContent = renderSeatCargoConfig(budget);
  if (powers.files.read("workspaces", cargoPath) !== cargoContent) {
    powers.files.write("workspaces", cargoPath, cargoContent);
  }
  const envPath = seatEnvFilePath(seat.seat);
  const envContent = renderSeatEnvFile(budget);
  if (powers.files.read("workspaces", envPath) !== envContent) {
    powers.files.write("workspaces", envPath, envContent);
  }
  return budget;
}

/** Best-effort removal of per-seat CPU budget files (and empty `.cargo` dir) when a project seat ends. */
export function cleanupSeatCpuBudget(
  seat: Pick<RunnerSeatRef, "seat">,
  powers: Pick<WorldPowers, "files" | "process" | "roots">,
): void {
  let removedCargo = false;
  try {
    removedCargo = powers.files.remove("workspaces", seatCargoConfigPath(seat.seat));
  } catch {
    // best-effort cleanup
  }
  try {
    powers.files.remove("workspaces", seatEnvFilePath(seat.seat));
  } catch {
    // best-effort cleanup
  }
  const workspacesRoot = powers.roots["workspaces"];
  if (removedCargo && typeof workspacesRoot === "string" && workspacesRoot.length > 0) {
    try {
      powers.process({
        executable: "rmdir",
        args: [`${seat.seat}/.cargo`],
        cwd: workspacesRoot,
      });
    } catch {
      // best-effort cleanup of empty .cargo dir before gitWorkspace.remove runs rmdir <seat>
    }
  }
}
