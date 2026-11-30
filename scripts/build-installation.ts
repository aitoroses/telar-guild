import * as Result from "effect/Result";
import { admitGuildConfig } from "../modules/config/index.ts";
import { guildInstallation } from "../modules/protocols/index.ts";

export const REBUILD_INSTALLATION_CMD: string = "bash scripts/build-installation.sh";

function toSingleQuotedJsString(raw: string): string {
  const json = JSON.stringify(raw);
  const inner = json.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'");
  return `'${inner}'`;
}

export function renderInstallationModule(): string {
  const admitted = admitGuildConfig({
    format: "telar-guild.config/1",
    seating: {},
    accounts: [],
    areas: [],
    projects: [],
  });
  if (Result.isFailure(admitted)) {
    throw new Error(`default guild config failed admission: ${JSON.stringify(admitted.failure)}`);
  }
  const compiled = guildInstallation(admitted.success);
  const specLiteral = toSingleQuotedJsString(compiled.canonical);

  return `const POINT_MAJORITY = "check:guild.majority";
const POINT_SCORE = "check:guild.score";
const POINT_SEND_HOOK = "hook:guild.send";
const BRIEF_ORIGIN_DENY_REASON = "a Brief to the user must come from its clarity step";
const GUILD_ROLES = new Set([
  "user",
  "chief-of-staff",
  "lead",
  "builder",
  "verifier",
  "reviewer",
  "architect",
  "maintainer",
]);
const DEFAULT_ROLE_SEATING = Object.freeze({
  user: Object.freeze({ manual: true }),
  "chief-of-staff": Object.freeze({ binding: "all" }),
  lead: Object.freeze({ binding: "scope" }),
  builder: Object.freeze({ binding: "scope" }),
  architect: Object.freeze({ binding: "case" }),
  verifier: Object.freeze({ binding: "case" }),
  reviewer: Object.freeze({ binding: "case" }),
  maintainer: Object.freeze({ binding: "all" }),
});

const SPEC_JSON =
  ${specLiteral};

export const guildSpec = JSON.parse(SPEC_JSON);

export const declare = Object.freeze({
  type: "declare",
  v: 1,
  name: "guild",
  capabilities: [],
  opens: [],
  fills: [POINT_MAJORITY, POINT_SCORE, POINT_SEND_HOOK],
  wraps: [],
});

const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const isNE = (v) => typeof v === "string" && v.length > 0;
const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;

function isPolicyExpect(v) {
  if (!isObj(v)) return false;
  if (v.kind === "continue") return Object.keys(v).length === 1;
  if (v.kind === "settle") return typeof v.outcome === "string" && Object.keys(v).length === 2;
  return false;
}

function sameDecision(a, b) {
  return (
    a.kind === b.kind && (a.kind === "continue" || (b.kind === "settle" && a.outcome === b.outcome))
  );
}

function evalMajority(args) {
  if (
    !isObj(args) ||
    !Array.isArray(args.answers) ||
    !isObj(args.params) ||
    !Number.isInteger(args.params.quorum) ||
    args.params.quorum < 1 ||
    !Array.isArray(args.params.thresholds) ||
    !args.params.thresholds.every((t) => isFiniteNum(t) && t >= 0 && t <= 1) ||
    !isNonNegInt(args.rung) ||
    !isNonNegInt(args.rungCount) ||
    !isPolicyExpect(args.expect)
  ) {
    return { ok: false, message: "Invalid guild.majority check arguments" };
  }
  for (const a of args.answers) {
    if (
      !isObj(a) ||
      !isNE(a.question) ||
      !isNE(a.questionVersion) ||
      !isNE(a.inputHash) ||
      !isNE(a.seat) ||
      !isNonNegInt(a.rung) ||
      !isFiniteNum(a.cost) ||
      typeof a.option !== "string" ||
      !isFiniteNum(a.probability)
    ) {
      return { ok: false, message: "Invalid guild.majority answer record" };
    }
  }
  const latest = args.answers[args.answers.length - 1];
  let decision = { kind: "continue" };
  if (latest !== undefined) {
    if (args.rung >= args.rungCount - 1) {
      decision = { kind: "settle", outcome: latest.option };
    } else {
      const votes = new Map();
      for (const a of args.answers) {
        const threshold = args.params.thresholds[a.rung];
        if (threshold !== undefined && a.probability >= threshold) {
          votes.set(a.option, (votes.get(a.option) ?? 0) + 1);
        }
      }
      for (const [outcome, count] of votes) {
        if (count >= args.params.quorum) {
          decision = { kind: "settle", outcome };
          break;
        }
      }
    }
  }
  return { ok: true, holds: sameDecision(decision, args.expect) };
}

function evalScore(args) {
  if (
    !isObj(args) ||
    !Array.isArray(args.answers) ||
    !isObj(args.params) ||
    !isNonNegInt(args.params.spread) ||
    !Number.isInteger(args.rung) ||
    !Number.isInteger(args.rungCount) ||
    !isPolicyExpect(args.expect)
  ) {
    return { ok: false, message: "Invalid guild.score check arguments" };
  }
  const scores = [];
  for (const a of args.answers) {
    if (
      !isObj(a) ||
      !isNE(a.question) ||
      !isNE(a.questionVersion) ||
      !isNE(a.inputHash) ||
      !isNE(a.seat) ||
      !isNonNegInt(a.rung) ||
      !isFiniteNum(a.cost) ||
      !Number.isInteger(a.score)
    ) {
      return { ok: false, message: "Invalid guild.score answer record" };
    }
    scores.push(a.score);
  }
  let decision = { kind: "continue" };
  if (args.rung >= args.rungCount - 1) {
    decision = { kind: "settle", outcome: "decided" };
  } else if (
    scores.length >= 2 &&
    Math.max(...scores) - Math.min(...scores) <= args.params.spread
  ) {
    decision = { kind: "settle", outcome: "agreed" };
  }
  return { ok: true, holds: sameDecision(decision, args.expect) };
}

function evalSendHook(args) {
  if (
    !isObj(args) ||
    !isObj(args.subject) ||
    !isObj(args.case) ||
    !isNE(args.case.id) ||
    !isNE(args.case.protocol) ||
    !isNE(args.toRole) ||
    !GUILD_ROLES.has(args.toRole) ||
    !isObj(args.seat) ||
    !isNE(args.seat.id) ||
    !isNE(args.seat.role) ||
    !GUILD_ROLES.has(args.seat.role) ||
    !isObj(args.seat.labels) ||
    typeof args.rendered !== "string"
  ) {
    return { ok: false, message: "Invalid guild.send hook arguments" };
  }
  const subject = args.subject;
  if (subject["_tag"] === "Message") {
    if (!isNE(subject.message) || !isNE(subject.messageKind)) {
      return { ok: false, message: "Invalid guild.send message subject" };
    }
    if (args.toRole === "user" || args.seat.role === "user") {
      const origin = subject.origin;
      const approved =
        isObj(origin) &&
        origin["_tag"] === "Step" &&
        args.case.protocol === "conversation" &&
        origin.step === "brief-clear";
      if (!approved) {
        return { ok: true, verdict: { allow: false, reason: BRIEF_ORIGIN_DENY_REASON } };
      }
    }
    return { ok: true, verdict: { allow: true } };
  }
  if (subject["_tag"] === "Draft" && isNE(subject.shape)) {
    return { ok: true, verdict: { allow: true } };
  }
  return { ok: false, message: "Invalid guild.send subject" };
}

export function call(frame) {
  const id = isObj(frame) && isNE(frame.id) ? frame.id : "unknown";
  if (!isObj(frame) || frame.type !== "call") {
    return {
      type: "error",
      id,
      code: "UNEXPECTED_FRAME",
      message: \`Expected call frame, got \${String(isObj(frame) ? frame.type : typeof frame)}\`,
    };
  }
  if (frame.wrap === true) {
    return { type: "error", id, code: "UNSUPPORTED_WRAP", message: "wrap calls are not supported" };
  }
  if (frame.point === POINT_MAJORITY) {
    const res = evalMajority(frame.args);
    return res.ok
      ? { type: "answer", id, value: { holds: res.holds } }
      : { type: "error", id, code: "INVALID_INPUT", message: res.message };
  }
  if (frame.point === POINT_SCORE) {
    const res = evalScore(frame.args);
    return res.ok
      ? { type: "answer", id, value: { holds: res.holds } }
      : { type: "error", id, code: "INVALID_INPUT", message: res.message };
  }
  if (frame.point === POINT_SEND_HOOK) {
    const res = evalSendHook(frame.args);
    return res.ok
      ? { type: "answer", id, value: res.verdict }
      : { type: "error", id, code: "INVALID_INPUT", message: res.message };
  }
  return {
    type: "error",
    id,
    code: "UNKNOWN_POINT",
    message: \`Unsupported extension point \${String(frame.point)}\`,
  };
}

export const guild = Object.freeze({
  config(options) {
    if (!isObj(options) || !isNE(options.name)) {
      throw new TypeError("guild.config requires a non-empty name");
    }
    const seating = isObj(options.seating) ? options.seating : {};
    const customRoles = isObj(seating.roles) ? seating.roles : {};
    const roles = {};
    for (const [role, defaults] of Object.entries(DEFAULT_ROLE_SEATING)) {
      const override = isObj(customRoles[role]) ? customRoles[role] : {};
      roles[role] = { ...defaults, ...override };
    }
    for (const [role, entry] of Object.entries(customRoles)) {
      if (!(role in roles) && isObj(entry)) {
        roles[role] = { ...entry };
      }
    }
    return {
      name: options.name,
      spec: isObj(options.spec) ? options.spec : guildSpec,
      ...(options.initialCases !== undefined ? { initialCases: options.initialCases } : {}),
      seating: { ...seating, roles },
      ...(options.checks !== undefined ? { checks: options.checks } : {}),
      ...(options.pollIntervalMs !== undefined ? { pollIntervalMs: options.pollIntervalMs } : {}),
    };
  },
});
`;
}

const entry = process.argv[1]?.replaceAll("\\", "/");
if (
  entry !== undefined &&
  (entry === "scripts/build-installation.ts" || entry.endsWith("/scripts/build-installation.ts"))
) {
  process.stdout.write(renderInstallationModule());
}
