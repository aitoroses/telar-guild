import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as Schema from "effect/Schema";
import {
  admitGuildConfigFile,
  type AdmittedGuildConfig,
  type RepoConfigData,
} from "../modules/config/index.ts";
import { MissingCaseHeadError, caseHead } from "../modules/protocols/index.ts";
import { defineQuery, withTrail } from "../modules/queries/index.ts";
import { resolvePinnedTelarBin } from "../modules/scenarios/index.ts";
import { guildPluginArgs, seatKit, writeSeatKit } from "./pilot/seat.ts";

const GUILD_ROOT = path.resolve(import.meta.dirname, "..");
const NE = Schema.NonEmptyString;
const Json = Schema.Record(Schema.String, Schema.Unknown);
type Json = typeof Json.Type;

const PilotFile = Schema.Struct({
  format: Schema.Literal("guild.pilot/1"),
  config: NE,
  chiefOfStaffThread: NE,
  checkouts: Schema.Record(Schema.String, Schema.Struct({ path: NE, project: NE })),
  readingSeating: Schema.Struct({
    provider: NE,
    model: NE,
    effort: NE,
    options: Schema.optionalKey(Schema.Array(NE)),
  }),
});
const Order = Schema.Struct({ project: NE, title: NE, doneWhen: NE, subtraction: NE });

const SeatLabel = Schema.Struct({
  key: NE,
  values: Schema.NonEmptyArray(NE),
});
const Debt = Schema.Struct({
  case: NE,
  role: NE,
  shape: NE,
  variants: Schema.NullOr(Schema.Array(NE)),
  seatLabel: Schema.optionalKey(SeatLabel),
  message: Schema.optionalKey(NE),
  boundReached: Schema.optionalKey(NE),
});
type Debt = typeof Debt.Type;
const Awaited = Schema.Struct({ check: NE, args: Json });
type Awaited = typeof Awaited.Type;
const HostView = Schema.Struct({
  awaitedChecks: Schema.Array(Awaited),
  unseatedDebts: Schema.Array(Debt),
  endedSeats: Schema.Array(NE),
});
type HostView = typeof HostView.Type;
const SeatView = Schema.Struct({
  debts: Schema.Array(Debt),
  cases: Schema.Array(
    Schema.Struct({
      id: NE,
      protocol: NE,
      parent: Schema.NullOr(NE),
      scope: Schema.NullOr(NE),
      state: NE,
      data: Json,
    }),
  ),
  messages: Schema.Array(
    Schema.Struct({
      case: NE,
      message: NE,
      kind: NE,
      delivery: NE,
      text: Schema.NullOr(Schema.String),
      read: Schema.Boolean,
    }),
  ),
});
type SeatView = typeof SeatView.Type;
const Thread = Schema.Struct({ id: NE, title: Schema.NullOr(Schema.String), status: NE });
type Thread = typeof Thread.Type;
const CheckRuns = Schema.Struct({
  check_runs: Schema.Array(Schema.Struct({ status: NE, conclusion: Schema.NullOr(Schema.String) })),
});
const Pulls = Schema.Array(
  Schema.Struct({
    number: Schema.Int,
    state: NE,
    merged_at: Schema.NullOr(Schema.String),
    merge_commit_sha: Schema.NullOr(Schema.String),
    head: Schema.Struct({ sha: NE }),
    base: Schema.Struct({ ref: NE }),
  }),
);
type Pull = (typeof Pulls.Type)[number];

const ActiveSeat = Schema.Struct({
  seat: NE,
  role: NE,
  binding_kind: Schema.String,
  bound_case: Schema.String,
  target: Schema.String,
  labels: Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
});
type ActiveSeat = typeof ActiveSeat.Type;
const ActiveSeats = defineQuery({
  name: "pilot-active-seats",
  version: 1,
  sql: `SELECT json_extract(b.payload, '$.seat_id') AS seat, json_extract(b.payload, '$.role') AS role,
    coalesce(json_extract(b.payload, '$.binding.kind'), '') AS binding_kind,
    coalesce(json_extract(b.payload, '$.binding.case_id'), '') AS bound_case,
    coalesce(json_extract(b.payload, '$.binding.case_id'), json_extract(b.payload, '$.binding.scope'), '') AS target,
    coalesce(json_extract(b.payload, '$.labels'), '{}') AS labels
    FROM facts b WHERE b.kind = 'seat-bound' AND NOT EXISTS (
      SELECT 1 FROM facts c WHERE c.kind = 'seat-closed'
      AND json_extract(c.payload, '$.seat_id') = json_extract(b.payload, '$.seat_id'))
    ORDER BY b.seq`,
  row: ActiveSeat,
});
const CaseScopes = defineQuery({
  name: "pilot-case-scopes",
  version: 1,
  sql: `SELECT case_id AS id, coalesce(json_extract(payload, '$.scope'), '') AS scope,
    coalesce(json_extract(payload, '$.origin.parent_case_id'), '') AS parent
    FROM facts WHERE kind = 'case-opened' ORDER BY seq`,
  row: Schema.Struct({ id: NE, scope: Schema.String, parent: Schema.String }),
});
const RunStart = defineQuery({
  name: "pilot-run-start",
  version: 1,
  sql: "SELECT min(at_ms) AS at FROM facts",
  row: Schema.Struct({ at: Schema.Int }),
});
const StepFacts = defineQuery({
  name: "pilot-step-facts",
  version: 1,
  sql: `SELECT at_ms AS at, kind, coalesce(case_id, '') AS case_id, payload FROM facts
    WHERE kind IN ('case-opened', 'step-taken', 'answer-recorded', 'check-observed') ORDER BY seq`,
  row: Schema.Struct({ at: Schema.Int, kind: NE, case_id: Schema.String, payload: NE }),
});
const StepPayload = Schema.fromJsonString(
  Schema.Struct({
    role: Schema.optionalKey(NE),
    seat_id: Schema.optionalKey(NE),
    shape: Schema.optionalKey(NE),
    payload: Schema.optionalKey(Json),
    check: Schema.optionalKey(NE),
    ok: Schema.optionalKey(Schema.Boolean),
    method: Schema.optionalKey(Json),
  }),
);

class HostError extends Error {}

interface Host {
  readonly trail: string;
  readonly state: string;
  readonly run: string;
  readonly telar: string;
  readonly configPath: string;
  readonly config: AdmittedGuildConfig;
  readonly cos: string;
  readonly checkouts: typeof PilotFile.Type.checkouts;
  readonly readingSeating: typeof PilotFile.Type.readingSeating;
}

function run(cmd: string, args: readonly string[], input?: string) {
  const out = spawnSync(cmd, [...args], { encoding: "utf8", input, maxBuffer: 64 << 20 });
  return { status: out.status ?? 1, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
}

function must(cmd: string, args: readonly string[], input?: string): string {
  const out = run(cmd, args, input);
  if (out.status !== 0) {
    throw new HostError(`${cmd} ${args.join(" ")} failed: ${out.stderr.trim() || out.stdout}`);
  }
  return out.stdout;
}

const decodeJson = <A>(schema: Schema.Decoder<A>, text: string): A =>
  Schema.decodeUnknownSync(Schema.fromJsonString(schema))(text);

const digestOf = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 12);

const threadTitle = (runId: string, seat: string, role: string): string =>
  `guild ${runId} ${seat} · ${role}`;
const runOf = (trail: string): string =>
  `r${(withTrail(trail, (db) => RunStart.run(db))[0]?.at ?? 0).toString(36)}`;

function telar(h: Host, verb: string, rest: readonly string[], input?: string): string {
  return must(
    h.telar,
    [verb, "--trail", h.trail, ...guildPluginArgs(h.configPath), ...rest],
    input,
  );
}

function apply(h: Host, inputs: readonly Json[], spec?: string): readonly Json[] {
  const out = telar(h, "apply", [...(spec ? ["--spec", spec] : []), "-"], JSON.stringify(inputs));
  return out
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => decodeJson(Json, line));
}

const hostView = (h: Host): HostView => decodeJson(HostView, telar(h, "show", ["--json"]));
const seatView = (h: Host, seat: string): SeatView =>
  decodeJson(SeatView, telar(h, "show", ["--seat", seat, "--json"]));

function repos(h: Host): readonly { readonly project: string; readonly repo: RepoConfigData }[] {
  return h.config.data.projects.flatMap((p) => p.repos.map((repo) => ({ project: p.id, repo })));
}
function repoOf(h: Host, by: { readonly repo?: unknown; readonly project?: unknown }) {
  const found = repos(h).find((r) => r.repo.id === by.repo || r.project === by.project)?.repo;
  if (found === undefined) throw new HostError(`no repo for ${JSON.stringify(by)}`);
  const slug = /github\.com[:/](.+?)(?:\.git)?$/.exec(found.remote)?.[1];
  if (slug === undefined) throw new HostError(`repo ${found.id} has no GitHub remote`);
  const checkout = h.checkouts[found.id];
  if (checkout === undefined) throw new HostError(`pilot.json names no checkout for ${found.id}`);
  return { repo: found, slug, clone: checkout.path, bbProject: checkout.project };
}

function ghRead<A>(schema: Schema.Decoder<A>, endpoint: string): A | undefined {
  const out = run("gh", ["api", endpoint]);
  if (out.status === 0) return decodeJson(schema, out.stdout);
  process.stderr.write(`pilot-host: gh api ${endpoint} failed, treated as pending\n`);
  return undefined;
}

export interface CheckRun {
  readonly status: string;
  readonly conclusion: string | null;
}

export function ciVerdict(runs: readonly CheckRun[]): boolean | undefined {
  if (runs.length === 0) return undefined;
  const done = runs.filter((r) => r.status === "completed");
  if (done.some((r) => !["success", "skipped"].includes(r.conclusion ?? ""))) return false;
  return done.length === runs.length ? true : undefined;
}

function ciGreen(slug: string, sha: string): boolean | undefined {
  const runs = ghRead(CheckRuns, `repos/${slug}/commits/${sha}/check-runs?per_page=100`);
  return runs === undefined ? undefined : ciVerdict(runs.check_runs);
}

const pullsOf = (slug: string, head: string, base: string): readonly Pull[] =>
  (ghRead(Pulls, `repos/${slug}/commits/${head}/pulls`) ?? []).filter((p) => p.base.ref === base);

const mergeCommitOf = (slug: string, head: string, base: string): string | undefined =>
  pullsOf(slug, head, base).find((p) => p.merged_at !== null && p.head.sha === head)
    ?.merge_commit_sha ?? undefined;

function testCount(clone: string, rev: string): number {
  const out = run("git", ["-C", clone, "grep", "-c", "-F", "#[test]", rev, "--"]);
  if (out.status > 1) throw new HostError(`git grep at ${rev} failed: ${out.stderr.trim()}`);
  return out.stdout
    .split("\n")
    .filter((line) => line.length > 0)
    .reduce((sum, line) => sum + Number(line.slice(line.lastIndexOf(":") + 1)), 0);
}

function observe(h: Host, awaited: Awaited): boolean | undefined {
  const { check, args } = awaited;
  const head = typeof args["head"] === "string" ? args["head"] : undefined;
  if (head === undefined) return undefined;
  if (check === "ci.green") return ciGreen(repoOf(h, args).slug, head);
  if (check !== "production.seen" && check !== "health.no-regression") return undefined;
  const { slug, clone, repo } = repoOf(h, args);
  const merged = mergeCommitOf(slug, head, repo.defaultBranch);
  if (merged === undefined) return undefined;
  const green = ciGreen(slug, merged);
  if (check === "production.seen" || green !== true) return green;
  must("git", ["-C", clone, "fetch", "-q", "origin", merged]);
  return testCount(clone, merged) >= testCount(clone, `${merged}^1`);
}

const listThreads = (h: Host): readonly Thread[] =>
  decodeJson(
    Schema.Array(Thread),
    must("bb", ["thread", "list", "--json", "--parent-thread", h.cos]),
  );

const threadOf = (h: Host, threads: readonly Thread[], seat: string): Thread | undefined =>
  threads.find((t) => t.title?.startsWith(`guild ${h.run} ${seat} ·`) === true);

function markTold(h: Host, key: string, digest: string): void {
  const dir = path.join(h.state, h.run, "told");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, key), digest);
}

function tellOnce(h: Host, thread: string, digest: string, text: string, key = thread): void {
  const file = path.join(h.state, h.run, "told", key);
  const had = existsSync(file);
  if (had && readFileSync(file, "utf8") === digest) return;
  if (text === "") {
    if (had) writeFileSync(file, digest);
    return;
  }
  const args = ["thread", "tell", thread, "--mode", "queue", "--message-file", "-"];
  must("bb", args, `guild ${digest}: ${text}`);
  markTold(h, key, digest);
}

const kitDir = (h: Host, seat: string): string => path.join(h.state, h.run, "seats", seat);

function workOf(seat: string, view: SeatView) {
  const unread = view.messages
    .filter((m) => m.delivery === "delivered" && !m.read)
    .map((m) => ({ case: m.case, message: m.message, kind: m.kind, text: m.text }));
  return {
    debts: view.debts,
    unread,
    digest: digestOf({ seat, debts: view.debts, unread }),
  };
}

const describeDebt = (d: Debt): string =>
  `- ${d.role} owes \`${d.shape}\` on case ${d.case}${d.message ? ` (message ${d.message})` : ""}${
    d.variants ? `, one of ${d.variants.join(", ")}` : ""
  }${d.seatLabel ? ` (label ${d.seatLabel.key}=${d.seatLabel.values.join("|")})` : ""}`;

const seatKey = (
  binding: string,
  target: string,
  role: string,
  labels: Readonly<Record<string, string>>,
): string =>
  `${binding}:${target}|${role}|${Object.entries(labels)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(",")}`;

function environment(
  state: string,
  seat: ActiveSeat,
  slugRepo: ReturnType<typeof repoOf>,
  head: string,
) {
  const { clone, repo } = slugRepo;
  if (seat.role === "lead") return clone;
  const dir = path.join(state, "worktrees", seat.seat);
  if (existsSync(dir)) return dir;
  must("git", ["-C", clone, "fetch", "-q", "origin", head === "" ? repo.defaultBranch : head]);
  must("git", [
    "-C",
    clone,
    "worktree",
    "add",
    ...(seat.role === "builder" ? ["-b", `guild/${seat.seat}`] : ["--detach"]),
    dir,
    "FETCH_HEAD",
  ]);
  return dir;
}

export interface VisibleCase {
  readonly id: string;
  readonly parent: string | null;
  readonly scope: string | null;
  readonly data: Readonly<Record<string, unknown>>;
}

export function seatCase<C extends VisibleCase>(
  cases: readonly C[],
  boundCase: string,
  seat: string,
): {
  readonly own: C;
  readonly data: Readonly<Record<string, unknown>>;
  readonly project: unknown;
} {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const own = byId.get(boundCase) ?? cases.find((c) => c.parent === null || !byId.has(c.parent));
  if (own === undefined) throw new HostError(`${seat} sees no case`);
  const chain: C[] = [];
  for (let c: C | undefined = own; c !== undefined && !chain.includes(c);) {
    chain.unshift(c);
    c = c.parent !== null ? byId.get(c.parent) : undefined;
  }
  const data = chain.reduce<Json>((acc, c) => ({ ...acc, ...c.data }), {});
  return { own, data, project: data["project"] ?? chain.findLast((c) => c.scope !== null)?.scope };
}

function seatSeat(h: Host, seat: ActiveSeat): void {
  const view = seatView(h, seat.seat);
  const { digest, ...work } = workOf(seat.seat, view);
  if (work.debts.length === 0 && work.unread.length === 0) return;
  const { own, data, project } = seatCase(view.cases, seat.bound_case, seat.seat);
  const at = repoOf(h, { project });
  const head = caseHead(own) ?? "";
  const debt = seat.bound_case === "" ? undefined : view.debts[0];
  const dir = kitDir(h, seat.seat);
  const draftFile = path.join(dir, "brief.draft.json");
  if (debt !== undefined) {
    mkdirSync(dir, { recursive: true });
    const msg = debt.message ? ["--message", debt.message] : [];
    telar(h, "draft", ["--seat", seat.seat, "--case", debt.case, ...msg, "--out", draftFile]);
  }
  const isCos = seat.role === "chief-of-staff";
  const env = isCos ? "your own" : environment(path.join(h.state, h.run), seat, at, head);
  const written = writeSeatKit(
    dir,
    seatKit({ trail: h.trail, seat: seat.seat, config: h.configPath }),
    {
      role: seat.role,
      case: own.id,
      title: String(data["title"]),
      doneWhen: String(data["doneWhen"]),
      subtraction: String(data["subtraction"]),
      repo: at.repo.id,
      environment: env,
      head: head === "" ? at.repo.defaultBranch : head,
      chiefOfStaff: h.cos,
      digest,
    },
    debt && { shape: debt.shape, draft: readFileSync(draftFile, "utf8").trim() },
  );
  if (isCos) {
    tellOnce(h, h.cos, digest, readFileSync(written.brief, "utf8"));
    return;
  }
  const seating: Host["readingSeating"] | undefined =
    own.protocol === "reading"
      ? h.readingSeating
      : Object.entries(h.config.data.seating).find(([role]) => role === seat.role)?.[1];
  if (seating === undefined) throw new HostError(`config seats no ${seat.role}`);
  const out = must("bb", [
    "thread",
    "spawn",
    "--json",
    "--project",
    at.bbProject,
    "--environment",
    env,
    "--permission-mode",
    "full",
    "--title",
    threadTitle(h.run, seat.seat, seat.role),
    "--parent-thread",
    h.cos,
    "--parent-notifications",
    "stuck",
    "--provider",
    seating.provider,
    "--model",
    seating.model,
    "--reasoning-level",
    seating.effort,
    ...(seating.options ?? []).flatMap((option) => ["--option", option]),
    "--prompt-file",
    written.brief,
  ]);
  markTold(h, decodeJson(Schema.Struct({ id: NE }), out).id, digest);
}

function bindSeats(h: Host, debts: readonly Debt[]) {
  const user = debts.filter((d) => d.role === "user");
  const rest = debts.filter((d) => d.role !== "user");
  if (rest.length === 0) return { user, nonUser: false };
  const scopes = new Map(withTrail(h.trail, (db) => CaseScopes.run(db)).map((c) => [c.id, c]));
  const scopeOf = (id: string): string => {
    const c = scopes.get(id);
    return c === undefined ? "" : c.scope || scopeOf(c.parent);
  };
  const existing = new Set(
    withTrail(h.trail, (db) => ActiveSeats.run(db)).map((s) =>
      seatKey(s.binding_kind, s.target, s.role, s.labels),
    ),
  );
  const inputs = new Map<string, Json>();
  for (const d of rest) {
    const labels: Readonly<Record<string, string>> = d.seatLabel
      ? { [d.seatLabel.key]: d.seatLabel.values[0] }
      : {};
    const binding =
      d.role === "chief-of-staff"
        ? "all"
        : d.role === "lead" || d.role === "builder"
          ? "scope"
          : "case";
    const target = binding === "all" ? "" : binding === "scope" ? scopeOf(d.case) : d.case;
    const key = seatKey(binding, target, d.role, labels);
    if (!existing.has(key) && !inputs.has(key)) {
      const bind: Json = binding === "all" ? { binding } : { binding, [binding]: target };
      inputs.set(key, { role: d.role, ...bind, ...(d.seatLabel ? { labels } : {}) });
    }
  }
  for (const input of inputs.values()) apply(h, [{ kind: "bind-seat", ...input }]);
  return { user, nonUser: true };
}

function tick(h: Host): void {
  apply(h, [{ kind: "clock", at: new Date().toISOString() }]);
  const threads = listThreads(h);
  for (const awaited of hostView(h).awaitedChecks) {
    const ok = observe(h, awaited);
    if (ok === undefined) continue;
    apply(h, [{ kind: "world-event", event: { kind: "check", ...awaited, ok } }]);
  }
  const view = hostView(h);
  const { user, nonUser } = bindSeats(h, view.unseatedDebts);
  const tellCos = (tag: string, list: readonly Debt[], head: string) => {
    const body = list.length > 0 ? `${head}\n${list.map(describeDebt).join("\n")}` : "";
    tellOnce(h, h.cos, digestOf({ [tag]: list }), body, `${h.cos}.${tag}`);
  };
  tellCos("user", user, "the User owes these answers. Bring each to the User.");
  tellCos(
    "unseated",
    nonUser ? hostView(h).unseatedDebts.filter((d) => d.role !== "user") : [],
    "these debts remain unseated after binding a seat; the host stopped binding.",
  );
  const seats = withTrail(h.trail, (db) => ActiveSeats.run(db));
  for (const s of seats)
    if (
      s.role === "chief-of-staff" ? !existsSync(kitDir(h, s.seat)) : !threadOf(h, threads, s.seat)
    )
      seatSeat(h, s);
  for (const seat of seats) {
    const thread = seat.role === "chief-of-staff" ? h.cos : threadOf(h, threads, seat.seat)?.id;
    const status = threads.find((t) => t.id === thread)?.status ?? "idle";
    if (thread === undefined || status !== "idle") continue;
    const shown = seatView(h, seat.seat);
    const { digest, ...work } = workOf(seat.seat, shown);
    if (work.debts.length === 0 && work.unread.length === 0) {
      tellOnce(h, thread, digest, "");
      continue;
    }
    const dir = kitDir(h, seat.seat);
    const viewFile = path.join(dir, "view.json");
    writeFileSync(viewFile, `${JSON.stringify(work, null, 2)}\n`);
    const lines = [
      ...work.debts.map(describeDebt),
      ...shown.cases
        .filter((c) => work.debts.some((d) => d.case === c.id))
        .map((c) => `- case ${c.id} is in state ${c.state}`),
      ...work.unread.map((m) => `- unread ${m.kind} ${m.message} on case ${m.case}`),
    ];
    const msg = `you have work.\n${lines.join("\n")}\nFull view: ${viewFile}. Run \`${path.join(dir, "seat")} show\` to read it and mark messages read.`;
    tellOnce(h, thread, digest, msg);
  }
  for (const awaited of view.awaitedChecks.filter((a) => a.check === "production.seen")) {
    mergeOnce(h, awaited, seats, threads);
  }
  for (const seat of view.endedSeats) {
    apply(h, [{ kind: "close-seat", seat }]);
    const thread = threadOf(h, threads, seat);
    if (thread !== undefined) must("bb", ["thread", "archive", thread.id]);
  }
}

function mergeOnce(
  h: Host,
  awaited: Awaited,
  seats: readonly ActiveSeat[],
  threads: readonly Thread[],
): void {
  const head = String(awaited.args["head"]);
  const { slug, repo } = repoOf(h, awaited.args);
  const pr = pullsOf(slug, head, repo.defaultBranch).find((p) => p.state === "open");
  if (pr === undefined) return;
  const ci = pr.head.sha === head ? ciGreen(slug, head) : undefined;
  if (pr.head.sha === head && ci === undefined) return;
  const refused =
    pr.head.sha !== head
      ? { status: 1, stderr: `its head moved to ${pr.head.sha}` }
      : ci === false
        ? { status: 1, stderr: "CI on that head is no longer green" }
        : run("gh", [
            "pr",
            "merge",
            String(pr.number),
            "--repo",
            slug,
            "--merge",
            "--match-head-commit",
            head,
          ]);
  if (refused.status === 0) return;
  const lead = seats.find((s) => s.role === "lead");
  const thread = lead && threadOf(h, threads, lead.seat);
  if (thread === undefined) return;
  const digest = digestOf({ merge: pr.number, head, pr: pr.head.sha, why: refused.stderr });
  const msg = `the host did not merge PR #${pr.number} at ${head}: ${refused.stderr.trim()}. The seen check will not hold. Escalate.`;
  tellOnce(h, thread.id, digest, msg, `${thread.id}.merge`);
}

function formatMs(ms: number): string {
  const s = Math.round(ms / 1000);
  return ms < 1000
    ? `${ms}ms`
    : s < 60
      ? `${s}s`
      : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
}

export function report(trail: string): string {
  const runId = runOf(trail);
  const since = new Map<string, number>();
  const rows: string[][] = [["case", "role", "seat", "thread", "start", "end", "duration", "paid"]];
  for (const f of withTrail(trail, (db) => StepFacts.run(db))) {
    const p = Schema.decodeUnknownSync(StepPayload)(f.payload);
    const start = since.get(f.case_id) ?? f.at;
    const row = (role: string, seat: string, paid: string) =>
      rows.push([
        f.case_id,
        role,
        seat,
        seat === "-" ? "-" : threadTitle(runId, seat, role),
        new Date(start).toISOString(),
        new Date(f.at).toISOString(),
        formatMs(f.at - start),
        paid,
      ]);
    if (f.kind === "answer-recorded" && p.role && p.seat_id) {
      const tag = p.payload?.["_tag"];
      row(p.role, p.seat_id, `${p.shape ?? ""}${typeof tag === "string" ? ` ${tag}` : ""}`);
    } else if (f.kind === "check-observed" && p.method === undefined && p.check) {
      row("world", "-", `${p.check} ${p.ok === true ? "ok" : "failed"}`);
    } else if (f.kind === "case-opened" || f.kind === "step-taken") {
      since.set(f.case_id, f.at);
    }
  }
  return `${rows.map((r) => r.join("\t")).join("\n")}\n`;
}

function host(flags: Readonly<Record<string, string>>): Host {
  const pilotPath = path.resolve(flags["--pilot"] ?? path.join(GUILD_ROOT, "pilot/pilot.json"));
  const pilot = decodeJson(PilotFile, readFileSync(pilotPath, "utf8"));
  const base = path.dirname(pilotPath);
  const trail = path.resolve(
    flags["--trail"] ?? path.join(GUILD_ROOT, ".telar/pilot/trail.sqlite"),
  );
  const configPath = path.resolve(base, pilot.config);
  return {
    trail,
    state: path.dirname(trail),
    run: existsSync(trail) ? runOf(trail) : "",
    telar: resolvePinnedTelarBin({ repoRoot: GUILD_ROOT }).binPath,
    configPath,
    config: admitGuildConfigFile(configPath),
    cos: pilot.chiefOfStaffThread,
    readingSeating: pilot.readingSeating,
    checkouts: Object.fromEntries(
      Object.entries(pilot.checkouts).map(([id, checkout]) => [
        id,
        { ...checkout, path: path.resolve(base, checkout.path) },
      ]),
    ),
  };
}

function order(h: Host, file: string): string {
  const o = decodeJson(Order, readFileSync(file, "utf8"));
  let spec: string | undefined;
  if (!existsSync(h.trail)) {
    mkdirSync(h.state, { recursive: true });
    spec = path.join(h.state, "spec.json");
    const script = path.join(GUILD_ROOT, "scripts/guild.ts");
    writeFileSync(spec, must(process.execPath, [script, "spec", "--config", h.configPath]));
  }
  const entries = apply(
    h,
    [{ kind: "open", protocol: "outcome", scope: o.project, data: { ...o } }],
    spec,
  );
  const opened = entries.find((e) => e["kind"] === "case-opened")?.["case"];
  return `${String(opened)}\n`;
}

const USAGE = "usage: pilot-host.ts <order <order.json> | tick | report> [--trail T] [--pilot P]";

function main(argv: readonly string[]): number {
  const [verb, ...rest] = argv;
  const file = verb === "order" ? rest.shift() : undefined;
  const flags: Record<string, string> = {};
  for (let i = 0; i < rest.length; i += 2) {
    const [flag = "", value] = [rest[i], rest[i + 1]];
    if (!["--trail", "--pilot"].includes(flag) || value === undefined) throw new HostError(USAGE);
    flags[flag] = value;
  }
  const h = host(flags);
  if (verb === "order" && file !== undefined) process.stdout.write(order(h, file));
  else if (verb === "tick") tick(h);
  else if (verb === "report") process.stdout.write(report(h.trail));
  else throw new HostError(USAGE);
  return 0;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    if (!(err instanceof HostError || err instanceof MissingCaseHeadError)) throw err;
    const prefix = err instanceof MissingCaseHeadError ? `${err.code}: ` : "";
    process.stderr.write(`pilot-host: ${prefix}${err.message}\n`);
    process.exitCode = 1;
  }
}
