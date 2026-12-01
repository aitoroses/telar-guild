import { RunnerError, type RunnerState } from "telar/spec";

export const BB_DEFAULT_BIN = "bb";

export interface BbSpawnSpec {
  readonly title: string;
  readonly project?: string | undefined;
  readonly environment: string;
  readonly parentThread?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
}

export interface BbShowResult {
  readonly id: string;
  readonly state: RunnerState;
  readonly providerId?: string | undefined;
}

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (o: Rec, k: string): string | undefined =>
  typeof o[k] === "string" && o[k].length > 0 ? o[k] : undefined;

export const bbThreadTitle = (installation: string, seat: string, role: string): string =>
  `telar ${installation} ${seat} · ${role}`;

export function bbSpawnArgs(spec: BbSpawnSpec): readonly string[] {
  const args = [
    "thread",
    "spawn",
    "--json",
    "--title",
    spec.title,
    "--parent-notifications",
    "off",
  ];
  const flags = [
    ["--project", spec.project],
    ["--environment", spec.environment],
    ["--parent-thread", spec.parentThread],
    ["--provider", spec.provider],
    ["--model", spec.model],
    ["--reasoning-level", spec.effort],
  ] as const;
  for (const [flag, val] of flags) if (val !== undefined) args.push(flag, val);
  return [...args, "--prompt-file", "-"];
}

export const bbProjectCreateArgs = (name: string, root: string): readonly string[] => [
  "project",
  "create",
  "--name",
  name,
  "--root",
  root,
  "--json",
];

export const bbTellArgs = (id: string): readonly string[] => [
  "thread",
  "tell",
  id,
  "--mode",
  "queue",
  "--message-file",
  "-",
];
export const bbShowArgs = (id: string): readonly string[] => ["thread", "show", id, "--json"];
export const bbArchiveArgs = (id: string): readonly string[] => ["thread", "archive", id, "--json"];

function parseJsonObj(stdout: string, cmd: string, wrapKey: string): Rec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch (err) {
    throw new RunnerError("RUNNER_ERROR", `${cmd} returned invalid JSON: ${String(err)}`);
  }
  if (!isRec(parsed)) {
    throw new RunnerError("RUNNER_ERROR", `${cmd} did not return a JSON object`);
  }
  return isRec(parsed[wrapKey]) ? parsed[wrapKey] : parsed;
}

export function parseBbProjectCreate(stdout: string): { readonly id: string } {
  const id = optStr(parseJsonObj(stdout, "bb project create", "project"), "id");
  if (id === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb project create reply missing project id");
  }
  return { id };
}

export function parseBbSpawn(stdout: string): { readonly id: string } {
  const id = optStr(parseJsonObj(stdout, "bb thread spawn", "thread"), "id");
  if (id === undefined) {
    throw new RunnerError("RUNNER_ERROR", "bb thread spawn reply missing thread id");
  }
  return { id };
}

export function parseBbShow(stdout: string, fallbackId: string): BbShowResult {
  const t = parseJsonObj(stdout, "bb thread show", "thread");
  const id = optStr(t, "id") ?? fallbackId;
  const providerId = optStr(t, "providerId");
  const ended =
    (t["archivedAt"] !== undefined && t["archivedAt"] !== null) ||
    (t["deletedAt"] !== undefined && t["deletedAt"] !== null);
  if (ended) {
    return { id, state: "ended", ...(providerId !== undefined ? { providerId } : {}) };
  }
  const status = optStr(t, "status");
  let state: RunnerState;
  if (status === "active") {
    state = "working";
  } else if (status === "idle" || status === "error") {
    state = "idle";
  } else {
    throw new RunnerError(
      "RUNNER_ERROR",
      `bb thread show returned unexpected status: ${String(status)}`,
    );
  }
  return { id, state, ...(providerId !== undefined ? { providerId } : {}) };
}
