// The model sees bounded evidence. Only this broker chooses a seat, reads a
// revision, invokes an interview or constructs a trail reference.
type Row = Record<string, unknown>;
export interface InvestigationIO {
  query: (args: string[]) => Row[];
  data: (id: string) => Row;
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
  return typeof value === "string" ? value.slice(0, 1200) : "";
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
    findings: list(chosen["findings"]).slice(0, 10),
    health: list(chosen["health"]).slice(0, 4),
    history: rows.flatMap((row) => list(row["decisions"])).slice(0, 8),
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
  const turn = turns.find((t) => t["result"] === "done") ?? turns[0];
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
        " If a decision needs clarification, return one open question for this participant about the evidence they used. Never request actions or private data. Return JSON {question:string|null}.",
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
      " Return JSON with summary (state limits and cite the selected outcome), and proposal null if clean or one object of short nonempty strings key,target,title,change,doneWhen,subtraction,risk,baseline,signal,criterion," +
      fields +
      ". Set risk to hygiene, structural or protected. No commands or raw logs. Omit private names. Use only evidence supplied. Avoid repeating a proposal already decided.",
    { ...context, question, response: response?.slice(0, 3000) ?? "No interview evidence" },
  );
  const out: Row = { summary: text(result["summary"]) };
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
    out["proposal"] = { ...picked, evidence };
  }
  return out;
}
