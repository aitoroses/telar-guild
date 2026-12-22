// The model sees bounded evidence. Only this broker chooses a seat, reads a
// revision, invokes an interview or constructs a trail reference.
type Row = Record<string, unknown>;
export interface InvestigationIO {
  query: (args: string[]) => Row[];
  data: (id: string) => Row;
  closedAt?: (id: string, project: string) => number | undefined;
  source: (repo: string, revision: string) => string;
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

function brief(value: unknown): string {
  return typeof value === "string"
    ? value.slice(0, 1200).replace(/\/(?:home|Users)\/[^\s]+/gu, "[private path]")
    : "";
}

// Keep the first recorded choice and the final handoff, even on a long case.
function trajectory(data: Row) {
  const all = list(data["decisions"]);
  return (all.length > 6 ? [...all.slice(0, 1), ...all.slice(-5)] : all).map((batch) => ({
    fact: brief(batch["fact"]),
    role: brief(batch["role"]),
    choices: list(batch["decisions"])
      .slice(0, 2)
      .map((choice) => ({
        decision: brief(choice["decision"]).slice(0, 480),
        why: brief(choice["why"]).slice(0, 280),
      })),
  }));
}

function followUp(history: Row[], chosen: Row, project: string, io: InvestigationIO) {
  const at = chosen["at"],
    elapsed = chosen["elapsedMs"];
  if (
    !io.closedAt ||
    chosen["state"] !== "closed" ||
    typeof at !== "number" ||
    typeof elapsed !== "number" ||
    elapsed < 0
  )
    return undefined;
  const pending = history.find(
    (r) =>
      r["project"] === project &&
      r["state"] === "observing" &&
      r["outcomeState"] === "closed" &&
      r["outcome"] !== chosen["case"] &&
      !list(r["observations"]).some((s) => s["sample"] === chosen["case"]),
  );
  if (!pending) return undefined;
  const delivered = text(pending["outcome"]);
  const end = io.closedAt(delivered, project);
  if (end === undefined || !Number.isFinite(end) || end >= at - elapsed) return undefined;
  return {
    improvement: text(pending["improvement"]),
    delivered,
    baseline: brief(pending["baseline"]),
    signal: brief(pending["signal"]),
    criterion: brief(pending["criterion"]),
  };
}

function take(source: Row, names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((name) => [name, text(source[name])]));
}

const retroGoal =
  "Retro improves the decisions agents make. Reconstruct the assignment, choices, constraints and evidence available at the time. Name one actionable improvement in the project, role, or tooling if supported.";
const gardenGoal =
  "Garden reduces the decisions agents need to make. Find a choice code structure, types or fast deterministic tooling could remove. Cite the revision and a measured observation from the supplied data. Never claim to have run a test. Propose a falsifiable experiment only if supported.";

export function analyze(task: Row, io: InvestigationIO): Row {
  const role = text(task["ref"]).split(":")[3];
  const retro = role === "retro";
  const project = text(task["project"]);
  const target = brief(task["targetOutcome"]);
  const work = brief(task["targetWork"]);
  const rows = io.query(
    retro
      ? ["retro-window", project, target || "all"]
      : ["garden-context", project, text(task["repo"])],
  );
  const candidates = rows.filter(
    (r) => r["protocol"] === "outcome" && (target ? r["case"] === target : r["state"] === "closed"),
  );
  const chosen = retro
    ? (candidates.find((row) => Number(row["reopens"]) > 0) ?? candidates[0])
    : candidates[0];
  if (!chosen) throw new Error("No eligible outcome");
  const id = text(chosen["case"]);
  const data = io.data(id);
  if (data["project"] !== project) throw new Error("Wrong project");
  const repo = brief(data["repo"]);
  if (!retro && repo !== task["repo"]) throw new Error("Wrong repository");
  const revision = brief(data["head"]);
  const source = repo && revision ? io.source(repo, revision) : "";
  if (!retro && !source) throw new Error("No local revision to inspect");
  const evidence = [{ kind: "case", id, title: text(chosen["title"]) }];
  const history = io
    .query(["improvement-history", project])
    .filter((r) => r["project"] === project);
  const follow = retro ? followUp(history, chosen, project, io) : undefined;
  const decisions = trajectory(data);
  const final = decisions.at(-1);
  if (final?.fact && /^f-\d+$/u.test(final.fact))
    evidence.push({ kind: "fact", id: final.fact, title: "Latest recorded decision" });
  const context = {
    project,
    repo,
    mode: task["mode"],
    objective: brief(task["prompt"]),
    id,
    revision,
    source,
    assignment: brief(data["doneWhen"]),
    limits: brief(data["outOfScope"]),
    decisions,
    reviewedBuild: brief(data["round"]),
    earlierFindings: list(chosen["findings"]).slice(-10),
    health: list(chosen["health"]).slice(0, 4),
    history: history.slice(0, 10).map((r) => ({
      key: brief(r["key"]),
      title: brief(r["title"]),
      disposition: r["disposition"],
      reason: brief(r["reason"]).slice(0, 420),
      result: r["result"],
      state: r["state"],
    })),
    recent: candidates.slice(0, 10).map((row) => ({
      id: row["case"],
      title: brief(row["title"]),
      reopens: row["reopens"],
      rounds: row["reviewRounds"],
      elapsedMs: row["elapsedMs"],
    })),
  };
  const turns = list(chosen["turns"]).filter((turn) =>
    work ? turn["fact"] === work : turn["role"] === "builder",
  );
  if (work && turns.length !== 1) throw new Error("Wrong work reference");
  const turn = turns.findLast((t) => t["result"] === "done") ?? turns.at(-1);
  let question, response;
  const goal = retro ? retroGoal : gardenGoal;
  if (
    retro &&
    task["interviews"] === true &&
    turn &&
    ["builder", "reviewer", "verifier"].includes(String(turn["role"]))
  ) {
    const seat = text(turn["seat"]);
    const fact = text(turn["fact"]);
    if (!/^s-\d+$/u.test(seat) || !/^f-\d+$/u.test(fact)) throw new Error("Invalid participant");
    const plan = io.ask(
      goal +
        " If a decision needs clarification, return one open question for this participant about the evidence they used. Separate earlier attempts from later fixes. Ask for their account without suggesting an answer or presuming a failure. Never request actions or private data. Return JSON {question:string|null}.",
      { ...context, role: turn["role"], result: turn["result"] },
    );
    if (plan["question"] !== null) {
      question = text(plan["question"], 600);
      response = io.interview(seat, fact, question);
      if (response) evidence.push({ kind: "fact", id: fact, title: "Participant work" });
    }
  }
  const note = response
    ? "Include recollection and verification strings. Paraphrase briefly and distinguish independent evidence from later memory."
    : "";
  const fields = retro ? "category" : "layerShift,empiricalEvidence";
  const report = retro
    ? "Include environment, assignment and project strings about what helped or hindered the decision."
    : "";
  const result = io.ask(
    goal +
      " " +
      note +
      " " +
      report +
      " Compare earlierFindings to the final build and later decisions. A reopened review is not a remaining defect. Separate recollection from verified facts. Do not extrapolate multiple findings on one outcome into a trend. Cite a current gap or return proposal null. Review prior declines and assessments. For Garden require a measured code or tooling observation at the revision, never just review history." +
      (follow
        ? " Return observation only if this later outcome tests the follow-up criterion. State the comparable measurement and evidence. Otherwise return observation null."
        : "") +
      " Return JSON with summary (state limits and cite the selected outcome), and proposal null if clean or one object of short nonempty strings key,target,title,change,doneWhen,subtraction,risk,baseline,signal,criterion," +
      fields +
      ". Set risk to hygiene, structural or protected. No commands or raw logs. Omit private names. Use only evidence supplied. Avoid repeating a proposal already decided.",
    {
      ...context,
      ...(follow ? { follow } : {}),
      question,
      response: response?.slice(0, 3000) ?? "No interview evidence",
    },
  );
  const out: Row = { summary: text(result["summary"]) };
  if (follow && result["observation"] != null)
    out["observation"] = {
      improvement: follow.improvement,
      sample: id,
      observation: text(result["observation"]),
      evidence: [...evidence, { kind: "case", id: follow.delivered, title: "Delivered change" }],
    };
  if (retro)
    out["report"] = {
      ...take(result, ["environment", "assignment", "project"]),
      basis: response ? "interview" : question ? "partial" : "records",
      evidence,
    };
  if (response)
    out["interview"] = { question, ...take(result, ["recollection", "verification"]), evidence };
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
      out["summary"] = "Already tracked. " + text(result["summary"]);
      return out;
    }
    out["proposal"] = { ...picked, evidence };
  }
  return out;
}
