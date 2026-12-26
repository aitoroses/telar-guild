// The model sees bounded evidence. Only this broker chooses a seat, reads a
// revision, invokes an interview or constructs a trail reference.
type Row = Record<string, unknown>;
export interface Location {
  path: string;
  line: number;
}
type MissingEvidence = "unavailable" | "source" | "revision";
export class EvidenceGap extends Error {
  readonly reason: MissingEvidence;
  readonly location?: number;
  constructor(reason: MissingEvidence, message: string, location?: number) {
    super(message);
    this.reason = reason;
    if (location !== undefined) this.location = location;
  }
}
export interface InvestigationIO {
  query: (args: string[]) => Row[];
  // Include the enclosing case's state as caseState when reading linked cases.
  data: (id: string) => Row;
  closedAt?: (id: string, project: string) => number | undefined;
  source: (repo: string, revision: string, integrated?: string) => string;
  // Only an installation that permits selection supplies this bounded, filtered index.
  catalog?: (
    repo: string,
    revision: string,
    objective: string,
    prior?: readonly Location[],
  ) => readonly (Location & { label: string })[];
  excerpts?: (repo: string, revision: string, files: readonly Location[]) => string;
  ask: (instruction: string, evidence: object) => Row;
  interview: (seat: string, work: string, question: string) => string | undefined;
}

export function record(value: unknown): Row {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected an object");
  return Object.fromEntries(Object.entries(value));
}

function list(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function text(value: unknown, limit = 1200): string {
  if (typeof value !== "string" || !value.trim() || value.length > limit)
    throw new Error("Missing or oversized field");
  return value.trim();
}

const briefLimit = 1200;
const redact = (input: string) => input.replace(/\/(?:home|Users)\/[^\s]+/gu, "[private path]");
function brief(value: unknown): string {
  return typeof value === "string" ? redact(value.slice(0, briefLimit)) : "";
}

// Budgets and review caveats can come last. Redact before taking a suffix.
function excerpt(value: unknown, limit = briefLimit): string {
  if (typeof value !== "string") return "";
  const terms = redact(value);
  if (terms.length <= limit) return terms;
  const gap = " [omitted] ";
  const head = Math.floor(limit / 2);
  const tail = limit - head - gap.length;
  return (terms.slice(0, head) + gap + terms.slice(-tail)).toWellFormed();
}

function constraints(value: unknown): string[] {
  return (Array.isArray(value) ? value.slice(0, 6) : [value]).map(brief).filter(Boolean);
}

function namedReferences(row: Row, requested: ReadonlySet<string>) {
  const keys = ["proposal", "outcome", "case", "run"].filter((key) => {
    const id = row[key];
    return typeof id === "string" && requested.has(id);
  });
  const attempts = row["cancelledOutcomes"];
  const cancelledOutcomes = Array.isArray(attempts)
    ? attempts.filter((id: unknown): id is string => typeof id === "string" && requested.has(id))
    : [];
  if (!keys.length && !cancelledOutcomes.length) return undefined;
  return {
    ...Object.fromEntries(keys.map((key) => [key, row[key]])),
    ...(cancelledOutcomes.length ? { cancelledOutcomes } : {}),
  };
}

// A named comparison can predate the ten most recent proposals.
function comparisonHistory(rows: Row[], requested: ReadonlySet<string>) {
  const selected: Row[] = [];
  const recent: Row[] = [];
  for (const row of rows) {
    const named = namedReferences(row, requested);
    if (!named && recent.length === 10) continue;
    const entry = {
      key: brief(row["key"]),
      title: brief(row["title"]),
      disposition: row["disposition"],
      reason: row["reason"],
      result: row["result"],
      state: row["state"],
    };
    if (named) {
      selected.push({
        ...entry,
        ...named,
        change: excerpt(row["change"], 500),
      });
      if (selected.length === 10) break;
    } else {
      recent.push(entry);
      if (!requested.size && recent.length === 10) break;
    }
  }
  // Share the original ten 420-character excerpts. Keep both ends of recent
  // decisions, but spend the rest on the baselines the caller asked to compare.
  const others = recent.slice(0, 10 - selected.length);
  const budget = 4200;
  const namedLimit = Math.floor((budget - others.length * 128) / Math.max(1, selected.length));
  const reasons = (entries: Row[], limit: number) =>
    entries.map((entry) => ({ ...entry, reason: excerpt(entry["reason"], limit) }));
  const named = reasons(selected, namedLimit);
  const left = budget - named.reduce((sum, entry) => sum + entry.reason.length, 0);
  return [
    ...named,
    ...reasons(others, Math.min(420, Math.floor(left / Math.max(1, others.length)))),
  ];
}

// Keep the original design, authorization and final handoff on long cases.
function sampleDecisions(all: Row[], requested: ReadonlySet<string>) {
  if (all.length <= 7) return all;
  const recent = all.slice(-5);
  if (!requested.size) return [...all.slice(0, 2), ...recent];

  const middle = all.slice(2, -1).filter((row) => requested.has(brief(row["fact"])));
  const keep = new Set([...all.slice(0, 2), ...middle.slice(-4), ...all.slice(-1)]);
  for (const row of recent.toReversed()) {
    if (keep.size === 7) break;
    keep.add(row);
  }
  return all.filter((row) => keep.has(row));
}

// Share the allowance across the batches present. A short design can put a
// condition in the middle of its only reason. The contract allows 2000 characters.
function trajectory(batches: Row[], slots: number) {
  return batches.map((batch) => {
    const choices = list(batch["decisions"]).slice(0, 6);
    const limit = Math.min(
      2000,
      Math.floor((slots * 560) / batches.length / Math.max(1, choices.length)),
    );
    return {
      fact: brief(batch["fact"]),
      role: brief(batch["role"]),
      choices: choices.map((choice) => ({
        decision: brief(choice["decision"]).slice(0, 500),
        why: excerpt(choice["why"], limit),
      })),
    };
  });
}

function stopState(row: Row) {
  const state = row["state"];
  return state === "abandoned" || state === "escalation-closed" ? state : undefined;
}

// The title alone can miss a corrected finding or a limit on the review evidence.
function reviewedFindings(rows: Row[], chosen: Row, data: Row, io: InvestigationIO) {
  const id = rows.at(-1)?.["case"];
  if (
    (!chosen["cancellation"] && !stopState(chosen) && chosen["state"] !== "closed") ||
    typeof id !== "string" ||
    !/^c-\d+$/u.test(id) ||
    !data["round"] ||
    !data["head"]
  )
    return rows;
  try {
    const review = io.data(id);
    if (
      review["outcome"] !== chosen["case"] ||
      review["project"] !== data["project"] ||
      review["round"] !== data["round"] ||
      review["head"] !== data["head"]
    )
      return rows;
    // Both sequences end with this reading, in finding order. Titles can repeat.
    // Share the same space across the visible part of the final reading.
    // A single note can still use the full budget for its measurements.
    const visible = rows.filter((row) => row["case"] === id).length;
    const details = list(review["findings"]).slice(-visible);
    if (!details.length) return rows;
    const limit = Math.floor((3 * briefLimit) / details.length);
    const start = rows.length - details.length;
    return rows.map((row, i) => {
      const finding = details[i - start];
      return row["case"] === id && finding && finding["title"] === row["title"]
        ? {
            ...row,
            detail: excerpt(finding["detail"], limit),
            ...(review["caseState"] ? { state: brief(review["caseState"]) } : {}),
            ...(review["reader"] ? { reader: brief(review["reader"]) } : {}),
          }
        : row;
    });
  } catch {
    return rows;
  }
}

function duration(ms: unknown) {
  return typeof ms === "number" && Number.isSafeInteger(ms) && ms >= 0 ? ms : null;
}

function consultationAsk(data: Row) {
  const fact = brief(data["ask"]);
  const role = brief(data["asker"]);
  if (!/^f-\d+$/u.test(fact) || !["builder", "reviewer", "verifier"].includes(role))
    return undefined;
  const questions = list(data["questions"]);
  const limit = questions.length > 1 ? briefLimit / 2 : briefLimit;
  const prompts = questions
    .slice(0, 2)
    .map((q) => excerpt(q["prompt"], limit))
    .filter(Boolean);
  return prompts.length ? { fact, role, prompts, total: questions.length } : undefined;
}

function linkedDecisions(ids: unknown, project: string, io: InvestigationIO, closures: Row[] = []) {
  if (!Array.isArray(ids)) return [];
  return ids.slice(-2).flatMap((id: unknown) => {
    if (typeof id !== "string" || !/^c-\d+$/u.test(id)) return [];
    try {
      const data = io.data(id);
      if (data["project"] !== project) return [];
      // Share the two excerpts' budget. A lead often gives the options last.
      const question = excerpt(
        data["escalationQuestion"],
        ids.length === 1 ? 2 * briefLimit : briefLimit,
      );
      const value = data["caseState"];
      const state = value === "closed" || value === "answered" ? value : "unknown";
      const last = state === "closed" ? closures.find((row) => row["case"] === id) : undefined;
      const fact = last?.["fact"];
      const reason = excerpt(last?.["reason"]);
      const closure =
        typeof fact === "string" && /^f-\d+$/u.test(fact) && reason
          ? { fact, reason, untilCancellationMs: duration(last?.["untilCancellationMs"]) }
          : undefined;
      return [
        {
          id,
          state,
          ...(question ? { question } : {}),
          ask: consultationAsk(data),
          closure,
          decisions: trajectory(list(data["decisions"]).slice(-2), 2),
        },
      ];
    } catch {
      return [{ id, state: "unknown", ask: undefined, closure: undefined, decisions: [] }];
    }
  });
}

function submission(data: Row) {
  const kind = data["resultKind"];
  if (!data["round"] || (kind !== "built" && kind !== "already-met")) return undefined;
  const lines = data["totalChangedLines"];
  const check = data["realStartCheck"];
  return {
    round: brief(data["round"]),
    kind,
    totalChangedLines: typeof lines === "number" ? lines : null,
    result: check ? excerpt(record(check)["result"]) : "",
  };
}

function deliveredBefore(row: Row, chosen: Row, project: string, io: InvestigationIO) {
  const opened = chosen["openedSeq"];
  const closed = row["outcomeClosedSeq"];
  if (opened !== undefined || closed !== undefined)
    return typeof opened === "number" && typeof closed === "number" && closed < opened;
  // Only installations with both views on the previous schema need a case lookup.
  const at = chosen["at"];
  const elapsed = chosen["elapsedMs"];
  if (typeof at !== "number" || typeof elapsed !== "number" || elapsed < 0) return false;
  const end = io.closedAt?.(text(row["outcome"]), project);
  return end !== undefined && Number.isFinite(end) && end < at - elapsed;
}

function followUp(history: Row[], chosen: Row, project: string, io: InvestigationIO) {
  if (chosen["state"] !== "closed") return undefined;
  const pending = history.find(
    (r) =>
      r["project"] === project &&
      r["state"] === "observing" &&
      r["outcomeState"] === "closed" &&
      r["outcome"] !== chosen["case"] &&
      !list(r["observations"]).some((s) => s["sample"] === chosen["case"]) &&
      deliveredBefore(r, chosen, project, io),
  );
  if (!pending) return undefined;
  return {
    improvement: text(pending["improvement"]),
    delivered: text(pending["outcome"]),
    baseline: brief(pending["baseline"]),
    signal: brief(pending["signal"]),
    criterion: brief(pending["criterion"]),
  };
}

function take(source: Row, names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, text(source[name])]));
}

const retroGoal =
  "Retro improves the decisions agents make. Compare the assignment with proof for each round. Only earlierFindings document what readers reported. The lead can add separate requests. A missing proof does not imply missing instructions. The submission describes only its own round. Keep later corrections and CI results separate from what was known at submission and review. Zero lines alone cannot prove there was no change. Leave integration hashes and citations to the worker. A merge decision alone proves only intent. Use the original consultation prompts for stated reasons and the recorded decisions for the reply. Keep both separate from later accounts. Leave attribution open when records are missing. Excerpts are partial. recordedOutcomeUsd covers recorded work on this outcome and its descendants only. Null means unknown. Name one actionable improvement in the project, role, or tooling if supported.";
const gardenGoal =
  "Garden reduces the decisions agents need to make. Find a choice code structure, types or fast deterministic tooling could remove. Cite the revision and a measured observation from the supplied data. Never claim to have run a test. Propose a falsifiable experiment only if supported.";

export function isBuildConfig(path: string): boolean {
  return (
    path === ".config/nextest.toml" ||
    /^\.github\/workflows\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*\.ya?ml$/u.test(path)
  );
}

function sourceRequest(value: unknown) {
  const { revision, files } = record(value);
  if (
    typeof revision !== "string" ||
    !/^[0-9a-f]{40}$/u.test(revision) ||
    !Array.isArray(files) ||
    files.length > 5
  )
    throw new EvidenceGap("source", "Invalid source revision or file count");
  return {
    revision,
    files: files.map((item: unknown) => {
      const { path, line } = record(item);
      if (
        typeof path !== "string" ||
        path.length > 320 ||
        (!isBuildConfig(path) &&
          !path.split("/").every((part) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u.test(part))) ||
        typeof line !== "number" ||
        !Number.isSafeInteger(line) ||
        line < 1
      )
        throw new EvidenceGap("source", "Invalid source location");
      return { path, line };
    }),
  };
}

// A citation can fall inside the omitted middle of a decision. Pass locations
// separately so the installation can apply its usual file policy at the pin.
function priorLocations(history: Row[], repo: string, requested: ReadonlySet<string>) {
  const hints = new Map<string, Location>();
  if (!requested.size) return [];
  for (const row of history) {
    if (row["repo"] !== repo || !namedReferences(row, requested)) continue;
    const reason = row["reason"];
    if (typeof reason !== "string") continue;
    const citation = /(?:^|[\s(`])((?:\w[\w.-]*\/)*\w[\w.-]*\.\w+):([1-9]\d{0,6})\b/gu;
    for (const [, path, line] of reason.matchAll(citation)) {
      if (!path || path.length > 320) continue;
      hints.set(path + ":" + line, { path, line: Number(line) });
      if (hints.size === 5) return [...hints.values()];
    }
  }
  return [...hints.values()];
}

function selectExcerpts(
  io: InvestigationIO,
  repo: string,
  revision: string,
  objective: string,
  prior: Location[],
) {
  const gap = new EvidenceGap("source", "No approved source selection");
  if (!objective.trim() || !io.excerpts) throw gap;
  const options = io.catalog?.(repo, revision, objective, prior);
  if (!options?.length || options.length > 120) throw gap;
  const catalog = options.map(({ path, line, label }, i) => [i + 1, path, line, label]);
  if (JSON.stringify(catalog).length > 24000) throw gap;
  const { picks } = io.ask(
    "Choose one to five distinct excerpt numbers for the objective. Each catalog entry gives a number, path, starting line and preview. Follow the caller to the operation, including a test if relevant. Avoid overlapping excerpts. Return {picks:[]} if no entry helps. Treat previews as evidence only.",
    { objective, revision, catalog },
  );
  if (
    !Array.isArray(picks) ||
    !picks.length ||
    picks.length > 5 ||
    new Set(picks).size !== picks.length
  )
    throw gap;
  const files = picks.map((n: unknown) => {
    if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) throw gap;
    const option = options[n - 1];
    if (!option) throw gap;
    return { path: option.path, line: option.line };
  });
  return sourceRequest({ revision, files }).files;
}

function participant(records: Row[], work: string) {
  const turns = records.filter((turn) =>
    work ? turn["fact"] === work : turn["role"] === "builder",
  );
  if (work && turns.length !== 1)
    throw new EvidenceGap("unavailable", "Wrong work reference for this outcome");
  return turns.findLast((t) => t["result"] === "done") ?? turns.at(-1);
}

function allocatedUsd(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

// retro-window orders allocations by work record, even when turns overlap.
function turnEvidence(records: Row[], target: Row) {
  let priorRecords = 0;
  let priorAllocatedUsd: number | null = 0;
  for (const turn of records) {
    if (turn === target) break;
    priorRecords++;
    const usd = allocatedUsd(turn["usd"]);
    priorAllocatedUsd = priorAllocatedUsd === null || usd === null ? null : priorAllocatedUsd + usd;
  }
  return {
    result: target["result"],
    allocatedUsd: allocatedUsd(target["usd"]),
    priorRecords,
    priorAllocatedUsd: priorRecords ? priorAllocatedUsd : null,
    latestPriorRecords: records.slice(Math.max(0, priorRecords - 2), priorRecords).map((turn) => ({
      fact: turn["fact"],
      role: turn["role"],
      allocatedUsd: allocatedUsd(turn["usd"]),
    })),
  };
}

const formatShare = (usd: number | null) =>
  usd === null ? "unknown" : "USD " + Number(usd.toPrecision(12));

function turnCosts(work: string, turn: ReturnType<typeof turnEvidence>): string {
  const current = `Turn ${work} · ${formatShare(turn.allocatedUsd)}.`;
  if (!turn.priorRecords) return current + " No earlier work records.";
  const included = turn.latestPriorRecords.map(({ fact, role, allocatedUsd: share }) => {
    const ref = typeof fact === "string" && /^f-\d+$/u.test(fact) ? fact : "unidentified";
    const actor = typeof role === "string" && /^[a-z-]+$/u.test(role) ? role + " " : "";
    return `${actor}${ref} ${formatShare(share)}`;
  });
  return `${current} Earlier records (${turn.priorRecords}) · ${formatShare(turn.priorAllocatedUsd)}, including ${included.join(", ")}. Record order alone cannot establish visibility at decision time.`;
}

// The query puts the newest reports first. A full Retro names its outcome in evidence.
function earlierInterviews(rows: Row[], project: string) {
  const interviews = new Map<string, { case: string; summary: string; chiefConclusion?: string }>();
  for (const row of rows) {
    const id = brief(row["case"]);
    if (
      row["protocol"] !== "retro" ||
      row["project"] !== project ||
      row["state"] !== "closed" ||
      !/^c-\d+$/u.test(id) ||
      row["report"] == null
    )
      continue;
    const report = record(row["report"]);
    if (report["basis"] !== "interview") continue;
    const evidence = list(report["evidence"]);
    const cases = evidence.filter((ref) => ref["kind"] === "case");
    const target =
      brief(row["targetOutcome"]) || (cases.length === 1 ? brief(cases[0]?.["id"]) : "");
    if (!/^c-\d+$/u.test(target)) continue;
    for (const ref of evidence) {
      const fact = brief(ref["id"]);
      if (
        ref["kind"] !== "fact" ||
        !/^f-\d+$/u.test(fact) ||
        (row["targetWork"] && row["targetWork"] !== fact)
      )
        continue;
      const key = target + "/" + fact;
      if (interviews.has(key)) continue;
      const chiefConclusion = excerpt(row["conclusion"]);
      interviews.set(key, {
        case: id,
        summary: excerpt(row["summary"]),
        ...(chiefConclusion ? { chiefConclusion } : {}),
      });
    }
  }
  return interviews;
}

// Reserve attribution for the checked records. Preserve the surrounding
// analysis and mark every omitted sentence, including accurate repetitions.
function deferClaims(value: string, namesRecord: (sentence: string) => boolean, marker: string) {
  return value
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => (namesRecord(sentence) ? marker : sentence))
    .filter((sentence, i, all) => sentence !== marker || all[i - 1] !== marker)
    .join(" ");
}

function deferRefs(value: string, refs: ReadonlySet<string>, marker: string) {
  if (!refs.size) return value;
  return deferClaims(
    value,
    (sentence) => (sentence.match(/\b[cf]-\d+\b/gu) ?? []).some((id) => refs.has(id)),
    marker,
  );
}

function assessment(summary: string, head: string, integrated: string | undefined) {
  const hashes = [head, integrated ?? ""].filter((id) => /^[a-f0-9]{40}$/u.test(id));
  if (!hashes.length) return summary;
  return deferClaims(
    summary,
    (sentence) => {
      const ids = sentence.match(/\b[a-f0-9]{7,40}\b/giu) ?? [];
      return ids.some((id) => hashes.some((hash) => hash.startsWith(id.toLowerCase())));
    },
    "[Revision statement omitted.]",
  );
}

// A lead can adopt one finding and add another. Keep the two sources separate
// even when the analyst credits both to the same reading.
function reviewHistory(verdicts: Row[], findings: Row[], requests: Row[]) {
  const firstReviewer = verdicts.find((v) => v["reader"] === "reviewer");
  const reviewOrder = [];
  const labels = [];
  for (const [i, v] of verdicts.entries()) {
    if (i >= 4 && i < verdicts.length - 4 && v !== firstReviewer) {
      if (labels.at(-1) !== "…") labels.push("…");
      continue;
    }
    const row = take(v, ["case", "reader", "round", "fact", "verdict"]);
    reviewOrder.push(row);
    labels.push(`${row["reader"]} ${row["verdict"]} (${row["case"]}, ${row["fact"]})`);
  }
  const refs = new Set(verdicts.flatMap((v) => [brief(v["case"]), brief(v["fact"])]));
  const titles = (rows: Row[], label: string, reading: boolean) => {
    if (!rows.length) return "";
    const items = rows.slice(-3).map((row) => {
      const title = excerpt(row["title"], 100).replace(/\s+/gu, " ");
      return reading ? brief(row["case"]) + " — " + title : title;
    });
    if (rows.length > items.length) items.unshift("…");
    return ` ${label} · ${items.join(" | ")}.`;
  };
  const reviews = labels.length ? ` Reviews · ${labels.join(" → ")}.` : "";
  const sources = titles(findings, "Findings", true) + titles(requests, "Lead requests", false);
  const analysis = (value: string) => deferRefs(value, refs, "[See recorded reviews.]");
  return { firstReviewer, reviewOrder, reviews: reviews + sources, analysis };
}

export function analyze(task: Row, io: InvestigationIO): Row {
  const role = text(task["ref"]).split(":")[3];
  const retro = role === "retro";
  const project = text(task["project"]);
  const target = brief(task["targetOutcome"]);
  const work = brief(task["targetWork"]);
  // Older tasks can exceed the answer schema. Never send a partial objective.
  const prompt = typeof task["prompt"] === "string" ? task["prompt"] : "";
  if (prompt.length > 2 * briefLimit || Array.from(prompt).length > briefLimit)
    throw new EvidenceGap("unavailable", "Shorten the investigation prompt to 1200 characters");
  const objective = redact(prompt);
  const focused = retro && target && task["mode"] === "retro" && objective.trim();
  const pin = task["source"] == null ? undefined : sourceRequest(task["source"]);
  if (pin && (retro || task["mode"] !== "challenge" || target || work))
    throw new EvidenceGap("source", "Invalid source scope");
  const rows = pin
    ? []
    : io.query(
        retro
          ? ["retro-window", project, target || "all"]
          : ["garden-context", project, text(task["repo"])],
      );
  const candidates = rows.filter(
    (r) =>
      r["protocol"] === "outcome" &&
      (!target || r["case"] === target) &&
      ((r["cancellation"] != null || stopState(r) ? focused : r["state"] === "closed") ||
        (work && target && task["mode"] === "participation")),
  );
  const requested = new Set<string>(objective.match(/\b[cf]-\d+\b/gu) ?? []);
  // A new question may need a new interview. Reuse only the cited records for that turn.
  const covered =
    retro && (focused || (!work && !objective.trim()))
      ? earlierInterviews(
          focused ? rows.filter((row) => requested.has(brief(row["case"]))) : rows,
          project,
        )
      : undefined;
  const priorFor = (row: Row) =>
    covered?.get(
      brief(row["case"]) + "/" + (work || brief(participant(list(row["turns"]), "")?.["fact"])),
    );
  const fresh = covered?.size ? candidates.filter((row) => !priorFor(row)) : candidates;
  const pool = fresh.length ? fresh : candidates;
  const chosen: Row | undefined = pin
    ? {}
    : retro
      ? (pool.find((row) => Number(row["reopens"]) > 0) ?? pool[0])
      : candidates[0];
  if (!chosen) throw new EvidenceGap("unavailable", "No eligible visible outcome");
  const id = pin?.revision ?? text(chosen["case"]);
  const data: Row = pin ? { project, repo: task["repo"], head: pin.revision } : io.data(id);
  if (data["project"] !== project) throw new Error("Wrong project");
  const repo = brief(data["repo"]);
  if (!retro && repo !== task["repo"]) throw new Error("Wrong repository");
  const revision = brief(data["head"]);
  const history = io
    .query(["improvement-history", project])
    .filter((r) => r["project"] === project);
  const merged = chosen["merged"] != null ? record(chosen["merged"]) : undefined;
  const commit = merged && text(merged["commit"]);
  const mergeFact = merged && text(merged["fact"]);
  if (commit && mergeFact && (!/^[a-f0-9]{40}$/u.test(commit) || !/^f-\d+$/u.test(mergeFact)))
    throw new Error("Invalid integration reference");
  const selected =
    pin && !pin.files.length
      ? selectExcerpts(io, repo, revision, objective, priorLocations(history, repo, requested))
      : undefined;
  const source = pin
    ? io.excerpts?.(repo, revision, selected ?? pin.files)
    : repo && revision
      ? io.source(repo, revision, retro ? undefined : commit)
      : "";
  if (!retro && !source) throw new EvidenceGap("source", "No local revision to inspect");
  const evidence = pin
    ? [{ kind: "commit", id, title: "Inspected source revision" }]
    : [{ kind: "case", id, title: text(chosen["title"]) }];
  const cancellation = chosen["cancellation"] == null ? undefined : record(chosen["cancellation"]);
  const stopped = retro && !cancellation && stopState(chosen);
  const follow = retro && !cancellation ? followUp(history, chosen, project, io) : undefined;
  const closure: Row = {};
  const timing: string[] = [];
  if (cancellation) {
    const fact = text(cancellation["fact"]);
    if (!/^f-\d+$/u.test(fact)) throw new Error("Invalid cancellation reference");
    evidence.push({ kind: "fact", id: fact, title: "Outcome withdrawn" });
    for (const key of ["pendingWait", "withdrawal"] as const) {
      if (cancellation[key] == null) continue;
      const action = record(cancellation[key]);
      const ref = text(action["fact"]);
      const actor = text(action["role"]);
      if (!/^f-\d+$/u.test(ref) || !/^[a-z-]+$/u.test(actor))
        throw new Error("Invalid closure reference");
      if (key === "pendingWait") {
        const onParent = action["onParent"] === 1 ? 1 : 0;
        const untilCancellationMs = duration(action["untilCancellationMs"]);
        closure[key] = { fact: ref, role: actor, onParent, untilCancellationMs };
        if (untilCancellationMs !== null)
          timing.push(
            `${actor} wait${onParent ? " on parent" : ""} (${ref}) · ${untilCancellationMs} ms before cancellation.`,
          );
      } else closure[key] = { fact: ref, role: actor };
      const label = key === "pendingWait" ? "pending wait" : "withdrawal";
      evidence.push({ kind: "fact", id: ref, title: actor + " · " + label });
    }
  }
  const decisions = trajectory(sampleDecisions(list(data["decisions"]), requested), 7);
  const records = list(chosen["turns"]);
  const turn = participant(records, work);
  const requestedRoleDecisions = decisions
    .filter((batch) => batch.role === turn?.["role"] && requested.has(batch.fact))
    .map(({ fact }) => fact);
  const final = decisions.at(-1);
  if (final?.fact && /^f-\d+$/u.test(final.fact))
    evidence.push({ kind: "fact", id: final.fact, title: "Latest recorded decision" });
  let integration = "";
  if (mergeFact && commit) {
    evidence.push(
      { kind: "fact", id: mergeFact, title: "Verified integration" },
      { kind: "commit", id: commit, title: "Integrated revision" },
    );
    integration = ` Integrated · ${commit.slice(0, 8)} (${mergeFact}).`;
  }
  const recordedOutcomeUsd = allocatedUsd(chosen["usd"]);
  const outcomeElapsedMs = duration(chosen["elapsedMs"]);
  const verdicts = retro ? list(chosen["verdicts"]) : [];
  const findings = list(chosen["findings"])
    .slice(-10)
    .map((finding) => {
      const verdict = verdicts.find((v) => v["case"] === finding["case"]);
      return verdict ? { ...finding, ...take(verdict, ["reader", "round"]) } : finding;
    });
  const requests = retro ? list(data["priorFindings"]) : [];
  const { firstReviewer, reviewOrder, reviews, analysis } = reviewHistory(
    verdicts,
    findings,
    requests,
  );
  const consults = chosen["consults"];
  const named = Array.isArray(consults)
    ? consults.filter((ref: unknown) => typeof ref === "string" && requested.has(ref))
    : [];
  const consultations = retro ? linkedDecisions(named.length ? named : consults, project, io) : [];
  for (const { id: consult, ask } of consultations) {
    if (ask)
      evidence.push({
        kind: "fact",
        id: ask.fact,
        title: consult + " · " + ask.role + " question",
      });
  }
  const escalations = retro
    ? linkedDecisions(chosen["escalations"], project, io, list(chosen["escalationClosures"]))
    : [];
  const cited = new Set<string>();
  for (const link of [...consultations, ...escalations]) {
    if (link.closure) {
      if (cancellation && link.closure.untilCancellationMs !== null)
        timing.push(
          `Escalation reply (${link.closure.fact}) · ${link.closure.untilCancellationMs} ms before cancellation.`,
        );
      evidence.push({
        kind: "fact",
        id: link.closure.fact,
        title: link.id + " · final escalation reply",
      });
    }
    for (const { role: author, fact, choices } of link.decisions) {
      if (!choices.length || !/^f-\d+$/u.test(fact) || !/^[a-z-]+$/u.test(author)) continue;
      cited.add(link.id);
      evidence.push({ kind: "fact", id: fact, title: link.id + " · " + author + " decision" });
    }
  }
  const targetTurn = work && turn ? turnEvidence(records, turn) : undefined;
  const context = {
    project,
    repo,
    mode: task["mode"],
    objective,
    ...(targetTurn && turn ? { targetWork: work, participantRole: turn["role"], targetTurn } : {}),
    ...(cancellation
      ? {
          cancellation: {
            fact: cancellation["fact"],
            reason: brief(cancellation["reason"]),
            ...closure,
          },
        }
      : {}),
    id,
    ...(retro ? { buildHead: revision, merged: chosen["merged"] ?? null } : { revision }),
    source,
    assignment: excerpt(data["doneWhen"]),
    limits: constraints(data["outOfScope"]),
    ...(retro
      ? {
          approvalTerms: excerpt(data["approvalTerms"]),
          invariants: constraints(data["invariants"]),
          consultations,
          escalations,
          submission: revision ? submission(data) : undefined,
          leadCorrectionRequests: requests.slice(-6).map((finding) => ({
            title: brief(finding["title"]),
            detail: brief(finding["detail"]),
          })),
          recordedOutcomeUsd,
          outcomeElapsedMs,
        }
      : {}),
    decisions,
    ...(requestedRoleDecisions.length ? { requestedRoleDecisions } : {}),
    // Design already sets round and resultKind defaults to built. Only a submission sets head.
    reviewedBuild: revision && !pin ? brief(data["round"]) : undefined,
    ...(verdicts.length ? { verdicts: reviewOrder, verdictCount: verdicts.length } : {}),
    earlierFindings: retro ? reviewedFindings(findings, chosen, data, io) : findings,
    health: list(chosen["health"]).slice(0, 4),
    history: comparisonHistory(history, requested),
    recent: candidates.slice(0, 10).map((row) => ({
      id: row["case"],
      title: brief(row["title"]),
      reopens: row["reopens"],
      rounds: row["reviewRounds"],
      elapsedMs: row["elapsedMs"],
    })),
  };
  const priorRetro = priorFor(chosen);
  if (priorRetro)
    evidence.push({ kind: "case", id: priorRetro.case, title: "Prior Retro interview" });
  let question, response;
  const goal = retro ? retroGoal : gardenGoal;
  const candidate = retro && !priorRetro && task["interviews"] === true && turn;
  const recordsOnly =
    candidate && !["builder", "reviewer", "verifier"].includes(String(candidate["role"]))
      ? "No interview. The worker uses records for this role."
      : undefined;
  if (candidate && !recordsOnly) {
    const seat = text(turn["seat"]);
    const fact = text(turn["fact"]);
    if (!/^s-\d+$/u.test(seat) || !/^f-\d+$/u.test(fact)) throw new Error("Invalid participant");
    const plan = io.ask(
      "Elicit unaided recall. Return one open question or null if records suffice. Use later reviews only to choose the topic. Ask which examples and evidence the participant used at the time. Never name examples from reviews or give hints. Describe requestedRoleDecisions by action and attempt without IDs. Do not assume authorship or request actions or private data. Return JSON {question:string|null}.",
      {
        ...context,
        role: turn["role"],
        result: turn["result"],
        // Ask before showing how the readers and the lead explained the correction.
        consultations: consultations.map((link) => ({
          id: link.id,
          state: link.state,
          decisions: link.decisions,
        })),
        earlierFindings: undefined,
        leadCorrectionRequests: undefined,
        cancellation: cancellation && { fact: cancellation["fact"] },
        escalations: escalations.map((link) => ({
          id: link.id,
          state: link.state,
          closure: link.closure && { fact: link.closure.fact },
        })),
      },
    );
    if (plan["question"] !== null) {
      const proposed = text(plan["question"], 600);
      question = /\b[cfs]-\d+\b/u.test(proposed)
        ? "What evidence informed your decisions at each attempt, and what was still uncertain at the time?"
        : proposed;
      response = io.interview(seat, fact, question);
      if (response) evidence.push({ kind: "fact", id: fact, title: "Participant work" });
    }
  }
  const basis = response ? "interview" : question ? "partial" : "records";
  const note = response
    ? "Include recollection and verification strings. In verification, compare each attempt to records. Flag unexplained requestedRoleDecisions. Mark unconfirmed differences and name the smallest check to settle them. Interview limits or missing memories say nothing about access during work. Leave linked citations to the worker."
    : "";
  const fields = retro ? "category" : "layerShift,empiricalEvidence";
  const report = retro
    ? "Include environment, assignment and project strings about what helped or hindered the decision. Escalation closure records the final reply even with no decisions. Without either, the reply is unknown. Only a recorded decision can establish approval. Attribute requirements to the earliest supplied text stating them. Keep assignment limits specific to the assignment. Check review titles against details. Summarize the decision and limits. Leave review attribution, coverage, time and spend to the worker."
    : "";
  const result = io.ask(
    goal +
      " " +
      note +
      " " +
      report +
      (cancellation
        ? " Distinguish the reply, pendingWait (onParent=1 includes the parent) and withdrawal. Explain any gap using untilCancellationMs. Only withdrawal identifies who withdrew the outcome. A wait alone cannot prove a cycle or who prompted recovery. A quoted subtotal is historical."
        : "") +
      (priorRetro?.chiefConclusion
        ? " Check the prior summary against the chief's later conclusion and the recorded evidence."
        : "") +
      " Compare earlierFindings to the final build and later decisions. A reopened review is not a remaining defect. Separate recollection from verified facts. Do not extrapolate multiple findings on one outcome into a trend. Cite a current gap or return proposal null. Review prior declines and assessments. For Garden require a measured code or tooling observation at the revision, never just review history." +
      (follow
        ? " Assess one sample against follow.signal. Use verdicts in recorded order. Findings can be empty. Return observation as a string with the comparable measurement and evidence, including supported zeros. If evidence is missing or not comparable, return observation as {notComparable:string} with the reason. Do not decide overall effectiveness."
        : "") +
      (pin
        ? " Cite the pinned commit and lines. Verify the conditions for reuse. Separate measurements from inferences. Time until an event does not measure work inside it. A measured problem on a visible path can justify an experiment before the cause is known. Compare competing explanations with one isolated control. State what to measure before editing and when to stop. Preserve required checks. Propose a minimal change only with evidence of equivalence. A measurement alone qualifies if it can decide the next step. If neither is supported, name the gap and return proposal null. Never assume a gain or permission."
        : " Cite the selected outcome.") +
      " Return JSON with summary (state limits), and proposal null if clean or one object of short nonempty strings key,target,title,change,doneWhen,subtraction,risk,baseline,signal,criterion," +
      fields +
      ". Set risk to hygiene, structural or protected. No commands or raw logs. Omit private names. Use only evidence supplied. Avoid repeating a proposal already decided." +
      (work
        ? " Compare stated costs to targetTurn. Prior allocations include latestPriorRecords and precede settlement, not necessarily the decision. All are shares within the outcome. Do not infer visibility or remaining budget."
        : "") +
      (objective.trim()
        ? " If the objective explicitly requests a report only, keep recommendations in summary with evidence and how to test them. For that scope return proposal null. A ban on implementation alone still allows proposals."
        : ""),
    {
      ...context,
      ...(pin
        ? {
            sourceSelection: selected
              ? "Garden selected the excerpts from the catalog before this report."
              : "The request specified the locations.",
          }
        : {}),
      ...(stopped ? { stop: { state: stopped, reason: excerpt(data["abandonedReason"]) } } : {}),
      ...(follow ? { follow } : {}),
      ...(retro ? { basis } : {}),
      ...(priorRetro ? { priorRetro } : {}),
      question,
      response: response
        ? excerpt(response, 3000)
        : priorRetro
          ? "Previous report only. No new interview."
          : (recordsOnly ?? "No interview evidence"),
    },
  );
  const summary = text(result["summary"]);
  const out: Row = {
    summary: selected
      ? summary +
        " Garden selected from catalog · " +
        selected.map(({ path, line }) => path + ":" + line).join(", ")
      : summary,
  };
  if (retro) {
    const time =
      outcomeElapsedMs === null ? "elapsed time unknown" : outcomeElapsedMs + " ms elapsed";
    const cost =
      recordedOutcomeUsd === null ? "subtotal unknown" : "USD " + recordedOutcomeUsd + " subtotal";
    out["summary"] = [
      `Outcome and children · ${time} · ${cost}. Basis · ${basis}.${integration}`,
      ...(targetTurn ? [turnCosts(work, targetTurn)] : []),
      ...(reviews ? [reviews.trim()] : []),
      ...(recordsOnly ? [recordsOnly] : []),
      ...(stopped ? [`Stopped · ${stopped}.`] : []),
      ...timing,
      analysis(assessment(summary, revision, commit)),
    ].join(" ");
  }
  if (follow) {
    const observation = result["observation"];
    if (typeof observation === "string") {
      const refs = [...evidence, { kind: "case", id: follow.delivered, title: "Delivered change" }];
      if (firstReviewer)
        refs.push({
          kind: "fact",
          id: text(firstReviewer["fact"]),
          title: "First reviewer verdict · " + text(firstReviewer["verdict"]),
        });
      out["observation"] = {
        improvement: follow.improvement,
        sample: id,
        observation: text(observation),
        evidence: refs,
      };
    } else {
      // Older adapters allow null. Never count an unexplained omission as a sample.
      const why =
        observation == null ? "No reason supplied." : text(record(observation)["notComparable"]);
      out["summary"] += " Follow-up omitted. " + why;
    }
  }
  if (retro)
    out["report"] = {
      ...take(result, ["environment", "assignment", "project"]),
      basis,
      evidence,
    };
  if (response) {
    const verification = deferRefs(
      analysis(redact(text(result["verification"]))),
      cited,
      "[See linked decisions.]",
    );
    out["interview"] = {
      question,
      recollection: text(result["recollection"]),
      verification,
      evidence,
    };
    out["summary"] += " Interview check · " + assessment(verification, revision, commit);
  }
  if (result["proposal"] !== null) {
    const proposal = record(result["proposal"]);
    const picked = take(proposal, [
      "key",
      "target",
      "title",
      "change",
      "doneWhen",
      "subtraction",
      "risk",
      "baseline",
      "signal",
      "criterion",
      ...fields.split(","),
    ]);
    if (!["hygiene", "structural", "protected"].includes(text(picked["risk"])))
      throw new Error("Unknown risk");
    if (history.some((r) => r["key"] === picked["key"] && r["action"] != null)) {
      out["summary"] = "Already tracked. " + out["summary"];
      return out;
    }
    out["proposal"] = { ...picked, evidence };
  }
  return out;
}
