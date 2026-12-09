import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  ActionError,
  contract,
  defineAction,
  defineView,
  guide,
  t,
  type RunnableAction,
  type StructContract,
  type TypeDef,
  type View,
  type ViewArg,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import { classifyRepoRemote } from "../../config/index.ts";

export const GITHUB_CLOSE_OUTCOME_PRS_ACTION_ID =
  "guild/action/github-close-outcome-prs/1" as const;

const NE = Schema.NonEmptyString;
const GITHUB_PAGE_SIZE = 100;
const MAX_PULL_PAGES = 10;
const GITHUB_GET_HEADERS = Object.freeze({
  Accept: "application/vnd.github+json",
  "User-Agent": "telar-guild",
});
const GITHUB_PATCH_HEADERS = Object.freeze({
  Accept: "application/vnd.github+json",
  "User-Agent": "telar-guild",
  "Content-Type": "application/json",
});

type Rec = Readonly<Record<string, unknown>>;
const isRec = (value: unknown): value is Rec => Predicate.isObject(value) && !Array.isArray(value);
const nonEmpty = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const isSecretNotFound = (err: unknown): boolean =>
  (isRec(err) && err["code"] === "SECRET_NOT_FOUND") ||
  (err instanceof Error && err.message.includes("SECRET_NOT_FOUND"));

export const OUTCOME_WITHDRAW_TARGET_KINDS = ["case", "seat", "head"] as const;

export const OutcomeWithdrawTargetRowSchema: Schema.Struct<{
  readonly kind: Schema.Literals<typeof OUTCOME_WITHDRAW_TARGET_KINDS>;
  readonly caseId: typeof Schema.NonEmptyString;
  readonly repo: Schema.NullOr<typeof Schema.NonEmptyString>;
  readonly value: typeof Schema.NonEmptyString;
}> = Schema.Struct({
  kind: Schema.Literals(OUTCOME_WITHDRAW_TARGET_KINDS),
  caseId: NE,
  repo: Schema.NullOr(NE),
  value: NE,
});
export type OutcomeWithdrawTargetRow = typeof OutcomeWithdrawTargetRowSchema.Type;

const TARGETS_SQL = `
WITH target AS (
  SELECT case_id
  FROM facts
  WHERE id = :triggerFact AND case_id IS NOT NULL
  LIMIT 1
),
rows(kind, caseId, repo, value) AS (
  SELECT 'case', t.case_id, NULL, t.case_id
  FROM target t
  UNION
  SELECT 'seat', t.case_id, NULL, json_extract(s.payload, '$.seat_id')
  FROM target t
  JOIN facts s ON s.case_id = t.case_id
  WHERE s.kind = 'seat-bound'
    AND COALESCE(json_extract(s.payload, '$.binding.kind'), 'case') = 'case'
    AND typeof(json_extract(s.payload, '$.seat_id')) = 'text'
    AND json_extract(s.payload, '$.seat_id') <> ''
  UNION
  SELECT 'head', t.case_id, json_extract(a.payload, '$.payload.repo'), lower(json_extract(a.payload, '$.payload.head'))
  FROM target t
  JOIN facts a ON a.case_id = t.case_id
  WHERE a.kind = 'answer-recorded'
    AND json_extract(a.payload, '$.shape') = 'outcome-build-result'
    AND json_extract(a.payload, '$.payload._tag') = 'Built'
    AND typeof(json_extract(a.payload, '$.payload.repo')) = 'text'
    AND json_extract(a.payload, '$.payload.repo') <> ''
    AND typeof(json_extract(a.payload, '$.payload.head')) = 'text'
    AND json_extract(a.payload, '$.payload.head') <> ''
)
SELECT kind, caseId, repo, value
FROM rows
ORDER BY CASE kind WHEN 'case' THEN 0 WHEN 'seat' THEN 1 ELSE 2 END, COALESCE(repo, ''), value
`
  .replaceAll(/\s+/g, " ")
  .trim();

export const outcomeWithdrawTargets: View<
  OutcomeWithdrawTargetRow,
  { readonly triggerFact: ViewArg<string> }
> = defineView({
  name: "outcome-withdraw-targets",
  summary: "Case id, case-bound seat ids, and repo-scoped Built head SHAs for a withdrawn outcome",
  args: {
    triggerFact: {
      schema: Schema.toStandardSchemaV1(NE),
      completes: "fact",
      description: "a case-withdrawn fact id, such as f-000001",
    },
  },
  row: Schema.toStandardSchemaV1(OutcomeWithdrawTargetRowSchema),
  sql: TARGETS_SQL,
  columns: {
    kind: "enum",
    caseId: "case",
    repo: "title",
    value: "title",
  },
  show: ["caseId", "kind", "repo", "value"],
  limit: 200,
  empty: "no withdraw targets for <triggerFact>",
  next: ["telar cases"],
  examples: ["telar query outcome-withdraw-targets f-000001"],
});

const text = t.string({ nonEmpty: true, audience: "agent" });

export type GithubCloseOutcomePrsInputFields = {
  readonly installation: TypeDef<string>;
  readonly project: TypeDef<string>;
  readonly triggerFact: TypeDef<string>;
  readonly resultKind: TypeDef<"built" | "already-met">;
  readonly apiScheme: TypeDef<"http" | "https">;
  readonly apiAuthority: TypeDef<string>;
};

const closeInputContract: StructContract<
  "github-close-outcome-prs-input",
  GithubCloseOutcomePrsInputFields
> = contract("github-close-outcome-prs-input", {
  installation: t.string({
    nonEmpty: true,
    audience: "agent",
    description: "Installation name owning the withdrawn outcome",
  }),
  project: t.string({
    nonEmpty: true,
    audience: "agent",
    description: "Project id of the withdrawn outcome",
  }),
  triggerFact: t.string({
    nonEmpty: true,
    audience: "agent",
    description: "Fact id of the case-withdrawn trigger fact",
  }),
  resultKind: t.enum(["built", "already-met"], {
    audience: "agent",
    description: "Outcome result kind at withdrawal time",
  }),
  apiScheme: t.enum(["http", "https"], {
    audience: "agent",
    description: "GitHub API URL scheme",
  }),
  apiAuthority: t.string({
    nonEmpty: true,
    audience: "agent",
    description: "GitHub API host[:port] authority",
  }),
});

const closedPrStruct = t.struct({
  repo: text,
  number: t.int({ min: 1, audience: "agent" }),
  headRef: text,
  headSha: text,
});

const closeOutputContract = contract("github-close-outcome-prs-output", {
  caseId: text,
  closed: t.array(closedPrStruct),
  checkedRepos: t.int({ min: 0, audience: "agent" }),
});

interface GithubRepoTarget {
  readonly id: string;
  readonly owner: string;
  readonly name: string;
}

interface OpenPull {
  readonly number: number;
  readonly headRef: string;
  readonly headSha: string;
  readonly headRepoKnown: boolean;
  readonly headRepoFullName: string | null | undefined;
  readonly headLabelOwner: string | undefined;
}

type AuthMode = "env:GH_TOKEN" | "env:GITHUB_TOKEN" | "none";

function createGithubClient(powers: WorldPowers, scheme: "http" | "https") {
  let resolvedAuth: AuthMode | undefined = scheme === "http" ? "none" : undefined;

  const call = (
    method: "GET" | "PATCH",
    url: string,
    mode: AuthMode,
    body?: string,
  ): WorldNetworkResponse =>
    powers.network({
      url,
      method,
      headers: method === "PATCH" ? GITHUB_PATCH_HEADERS : GITHUB_GET_HEADERS,
      ...(body !== undefined ? { body } : {}),
      ...(mode !== "none" ? { bearerSecret: mode } : {}),
    });

  return (
    method: "GET" | "PATCH",
    url: string,
    options: { readonly authErrorOn404: boolean; readonly body?: string },
  ): WorldNetworkResponse => {
    let resp: WorldNetworkResponse | undefined;
    if (resolvedAuth !== undefined) {
      resp = call(method, url, resolvedAuth, options.body);
    } else {
      for (const mode of ["env:GH_TOKEN", "env:GITHUB_TOKEN", "none"] as const) {
        try {
          resp = call(method, url, mode, options.body);
          resolvedAuth = mode;
          break;
        } catch (err: unknown) {
          if (mode !== "none" && isSecretNotFound(err)) continue;
          throw err;
        }
      }
      if (resp === undefined) {
        throw new ActionError("GITHUB_AUTH_REQUIRED", `Unable to call ${method} ${url}`);
      }
    }
    if (
      resolvedAuth === "none" &&
      scheme === "https" &&
      (resp.status === 401 ||
        resp.status === 403 ||
        (options.authErrorOn404 && resp.status === 404))
    ) {
      throw new ActionError(
        "GITHUB_AUTH_REQUIRED",
        `GitHub authentication required (set GH_TOKEN or GITHUB_TOKEN) for ${method} ${url} (status ${String(resp.status)})`,
      );
    }
    return resp;
  };
}

function parseJson(body: string, label: string): unknown {
  try {
    return JSON.parse(body);
  } catch (err: unknown) {
    throw new ActionError("INVALID_GITHUB_RESPONSE", `Invalid JSON from ${label}: ${String(err)}`);
  }
}

function resolveProjectGithubRepos(rules: unknown, projectId: string): readonly GithubRepoTarget[] {
  if (!isRec(rules)) return [];
  const projects = rules["projects"];
  if (!isRec(projects)) return [];
  const project = projects[projectId];
  if (!isRec(project)) return [];
  const rawRepos = project["repos"];
  if (!Array.isArray(rawRepos)) return [];
  const out: GithubRepoTarget[] = [];
  const seen = new Set<string>();
  for (const raw of rawRepos) {
    if (!isRec(raw)) continue;
    const id = nonEmpty(raw["id"]);
    const remote = nonEmpty(raw["remote"]);
    if (id === undefined || remote === undefined) continue;
    const classified = classifyRepoRemote(remote);
    if (classified["_tag"] !== "GitHub") continue;
    const slugKey = `${classified.owner.toLowerCase()}/${classified.name.toLowerCase()}`;
    if (seen.has(slugKey)) continue;
    seen.add(slugKey);
    out.push({ id, owner: classified.owner, name: classified.name });
  }
  return out;
}

function isSeatBranch(
  headRef: string,
  installation: string,
  seatIds: ReadonlySet<string>,
): boolean {
  const prefix = `seat/${installation}/`;
  if (!headRef.startsWith(prefix)) return false;
  const seatId = headRef.slice(prefix.length);
  return seatId.length > 0 && !seatId.includes("/") && seatIds.has(seatId);
}

function hasSameRepoProvenance(pr: OpenPull, repo: GithubRepoTarget): boolean {
  if (pr.headRepoKnown) {
    return (
      typeof pr.headRepoFullName === "string" &&
      pr.headRepoFullName.toLowerCase() === `${repo.owner}/${repo.name}`.toLowerCase()
    );
  }
  if (pr.headLabelOwner !== undefined) {
    return pr.headLabelOwner.toLowerCase() === repo.owner.toLowerCase();
  }
  return true;
}

function matchesBuiltHead(headShaLower: string, builtHeads: ReadonlySet<string>): boolean {
  if (builtHeads.has(headShaLower)) return true;
  for (const h of builtHeads) {
    if (h.length >= 7 && headShaLower.startsWith(h)) return true;
  }
  return false;
}

function parseOpenUnmergedPull(item: unknown): OpenPull | undefined {
  if (!isRec(item)) return undefined;
  if (item["state"] !== "open") return undefined;
  if (item["merged_at"] !== null && item["merged_at"] !== undefined) return undefined;
  const num = item["number"];
  if (typeof num !== "number" || !Number.isInteger(num) || num <= 0) return undefined;
  const head = item["head"];
  if (!isRec(head)) return undefined;
  const headSha = nonEmpty(head["sha"]);
  const headRef = nonEmpty(head["ref"]);
  if (headSha === undefined || headRef === undefined) return undefined;
  const headRepoKnown = Object.hasOwn(head, "repo");
  const rawHeadRepo = head["repo"];
  const headRepoFullName = headRepoKnown
    ? isRec(rawHeadRepo)
      ? (nonEmpty(rawHeadRepo["full_name"]) ?? null)
      : null
    : undefined;
  const rawLabel = nonEmpty(head["label"]);
  const colonAt = rawLabel?.indexOf(":") ?? -1;
  const headLabelOwner =
    rawLabel !== undefined && colonAt > 0 ? rawLabel.slice(0, colonAt) : undefined;
  return { number: num, headRef, headSha, headRepoKnown, headRepoFullName, headLabelOwner };
}

function fetchOpenPulls(
  request: ReturnType<typeof createGithubClient>,
  repoBase: string,
): readonly OpenPull[] {
  const pulls: OpenPull[] = [];
  for (let page = 1; page <= MAX_PULL_PAGES; page += 1) {
    const url = `${repoBase}/pulls?state=open&per_page=${String(GITHUB_PAGE_SIZE)}&page=${String(page)}`;
    const resp = request("GET", url, { authErrorOn404: true });
    if (resp.status < 200 || resp.status >= 300) {
      throw new ActionError(
        "GITHUB_API_ERROR",
        `GitHub open pulls request failed (status ${String(resp.status)}): ${resp.body}`,
      );
    }
    const parsed = parseJson(resp.body, url);
    if (!Array.isArray(parsed)) {
      throw new ActionError(
        "INVALID_GITHUB_RESPONSE",
        `GitHub open pulls response must be a JSON array`,
      );
    }
    for (const item of parsed) {
      const pr = parseOpenUnmergedPull(item);
      if (pr !== undefined) pulls.push(pr);
    }
    if (parsed.length < GITHUB_PAGE_SIZE) return pulls;
  }
  throw new ActionError(
    "GITHUB_API_ERROR",
    `GitHub open pulls pagination exceeded ${String(MAX_PULL_PAGES)} pages`,
  );
}

/**
 * Closes open, unmerged GitHub pull requests belonging to a withdrawn outcome, matching only
 * deterministic trail signals: repo-scoped Built head SHAs and installation-scoped case-bound
 * seat branches (`seat/<installation>/<seatId>`) with same-repo provenance.
 */
export const githubCloseOutcomePrs: RunnableAction<
  typeof GITHUB_CLOSE_OUTCOME_PRS_ACTION_ID,
  StructContract<"github-close-outcome-prs-input", GithubCloseOutcomePrsInputFields>
> = defineAction({
  id: GITHUB_CLOSE_OUTCOME_PRS_ACTION_ID,
  input: closeInputContract,
  output: closeOutputContract,
  guide: guide`Close open unmerged GitHub pull requests belonging to a withdrawn outcome without touching merged PRs, AlreadyMet commits, or unrelated PRs.`,
  run: (input, powers) => {
    const rows = powers.read.query(outcomeWithdrawTargets, { triggerFact: input.triggerFact });
    let caseId: string | undefined;
    const seatIds = new Set<string>();
    const builtHeadsByRepo = new Map<string, Set<string>>();
    for (const row of rows) {
      if (row.kind === "case") {
        caseId ??= row.caseId;
      } else if (row.kind === "seat") {
        caseId ??= row.caseId;
        seatIds.add(row.value);
      } else {
        caseId ??= row.caseId;
        if (row.repo !== null) {
          let repoHeads = builtHeadsByRepo.get(row.repo);
          if (repoHeads === undefined) {
            repoHeads = new Set<string>();
            builtHeadsByRepo.set(row.repo, repoHeads);
          }
          repoHeads.add(row.value.toLowerCase());
        }
      }
    }
    if (caseId === undefined) {
      throw new ActionError(
        "WITHDRAW_TARGET_NOT_FOUND",
        `No withdrawn outcome target found for trigger fact ${input.triggerFact}`,
      );
    }

    const repos = resolveProjectGithubRepos(powers.read.rules(), input.project);
    if (repos.length === 0) {
      return { caseId, closed: [], checkedRepos: 0 };
    }

    const request = createGithubClient(powers, input.apiScheme);
    const closed: {
      readonly repo: string;
      readonly number: number;
      readonly headRef: string;
      readonly headSha: string;
    }[] = [];

    for (const repo of repos) {
      const repoBase = `${input.apiScheme}://${input.apiAuthority}/repos/${repo.owner}/${repo.name}`;
      const openPulls = fetchOpenPulls(request, repoBase);
      const repoBuiltHeads = builtHeadsByRepo.get(repo.id);
      const matched = new Map<number, OpenPull>();
      for (const pr of openPulls) {
        const matchesBySha =
          repoBuiltHeads !== undefined &&
          matchesBuiltHead(pr.headSha.toLowerCase(), repoBuiltHeads);
        const matchesByBranch =
          isSeatBranch(pr.headRef, input.installation, seatIds) && hasSameRepoProvenance(pr, repo);
        if (matchesBySha || matchesByBranch) matched.set(pr.number, pr);
      }
      const ordered = [...matched.values()].toSorted((a, b) => a.number - b.number);
      for (const pr of ordered) {
        const prUrl = `${repoBase}/pulls/${String(pr.number)}`;
        const patchResp = request("PATCH", prUrl, {
          authErrorOn404: false,
          body: JSON.stringify({ state: "closed" }),
        });
        if (patchResp.status >= 200 && patchResp.status < 300) {
          closed.push({
            repo: repo.id,
            number: pr.number,
            headRef: pr.headRef,
            headSha: pr.headSha,
          });
          continue;
        }
        if (patchResp.status === 422) {
          const checkResp = request("GET", prUrl, { authErrorOn404: false });
          if (checkResp.status >= 200 && checkResp.status < 300) {
            const current = parseJson(checkResp.body, prUrl);
            if (isRec(current) && current["state"] === "closed") {
              if (current["merged_at"] === null || current["merged_at"] === undefined) {
                closed.push({
                  repo: repo.id,
                  number: pr.number,
                  headRef: pr.headRef,
                  headSha: pr.headSha,
                });
              }
              continue;
            }
          }
        }
        throw new ActionError(
          "GITHUB_API_ERROR",
          `Failed to close pull request ${repo.owner}/${repo.name}#${String(pr.number)} (status ${String(patchResp.status)}): ${patchResp.body}`,
        );
      }
    }

    return { caseId, closed, checkedRepos: repos.length };
  },
});
