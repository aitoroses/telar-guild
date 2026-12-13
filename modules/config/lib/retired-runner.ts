import type { ConfigPathSegment, ConfigValidationError } from "./schema.ts";

/** The bb runner's id. bb stays only as the `guild/surface/bb/1` inbox and attach surface. */
export const RETIRED_BB_RUNNER_ID = "guild/runner/bb/1" as const;

export const RETIRED_RUNNER_REASON: string = `RETIRED_RUNNER: runner "${RETIRED_BB_RUNNER_ID}" was removed`;

export const RETIRED_RUNNER_FIX: string =
  'Seat the role on guild/runtime/acp/1 profiles, or set manual: true. bb stays available as surfaces["guild/surface/bb/1"].';

const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;

const namesRetired = (entry: unknown): boolean =>
  isObject(entry) && Reflect.get(entry, "runner") === RETIRED_BB_RUNNER_ID;

/** Each seating path, default or role level, that still names the retired bb runner. */
export function retiredRunnerPaths(seating: unknown): readonly (readonly ConfigPathSegment[])[] {
  const roles: unknown = isObject(seating) ? Reflect.get(seating, "roles") : undefined;
  const rolePaths = isObject(roles)
    ? Object.entries(roles)
        .filter(([, entry]) => namesRetired(entry))
        .map(([role]) => ["seating", "roles", role, "runner"])
    : [];
  return namesRetired(seating) ? [["seating", "runner"], ...rolePaths] : rolePaths;
}

/** A seating's decode errors with each retired runner refused by name in place of its unknown field. */
export function refuseRetiredRunners(
  seating: unknown,
  errors: readonly ConfigValidationError[],
): readonly ConfigValidationError[] {
  const retired = retiredRunnerPaths(seating);
  return [
    ...errors.filter(
      (error) => !retired.some((path) => error.path.every((segment, i) => path[i] === segment)),
    ),
    ...retired.map((path): ConfigValidationError => ({
      stage: "semantic",
      path,
      code: "RetiredRunner",
      reason: RETIRED_RUNNER_REASON,
      fix: RETIRED_RUNNER_FIX,
    })),
  ];
}
