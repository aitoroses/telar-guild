import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  answer,
  compile,
  contract,
  defineClass,
  fields,
  installation,
  protocol as defineProtocol,
  role,
  step,
  t,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { call } from "../../../installation/installation.mjs";
import {
  decodeSendHookArgsWire,
  decodeSendVerdictWire,
  repoRelativePath,
  testConfig,
  toTeam,
  toWire,
} from "../../config/index.ts";
import { canonicalJcs, resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import * as p from "../../protocols/index.ts";
import { defineQuery, withTrail } from "../../queries/index.ts";
import { buildMessagesScenarios, scenario, scenarioId } from "../index.ts";
import { REPO_ROOT, telar } from "./telar.ts";

const NE = Schema.NonEmptyString;
const VectorsSchema = Schema.Struct({
  vectors: Schema.NonEmptyArray(
    Schema.Struct({ name: NE, args: Schema.Unknown, verdict: Schema.Unknown }),
  ),
  malformedVerdicts: Schema.NonEmptyArray(Schema.Unknown),
});
const SeatRows = defineQuery({
  name: "seats-and-cases",
  version: 1,
  sql: "SELECT kind, payload FROM facts WHERE kind IN ('case-opened', 'seat-bound') ORDER BY seq ASC",
  row: Schema.Struct({ kind: NE, payload: NE }),
});
const sendCall = (seatRole: string) => ({
  type: "call",
  id: "h-1",
  point: "hook:guild.send",
  args: {
    subject: { _tag: "Draft", shape: "outcome-answer" },
    case: { id: "c-000001", protocol: "outcome", project: "beta", scope: "beta" },
    toRole: seatRole,
    seat: { id: "s-000001", role: seatRole, labels: {} },
    rendered: '{"format":"telar.draft/1"}',
  },
});
const directBriefCall = (protocol: string, origin?: unknown) => ({
  type: "call",
  id: "h-origin",
  point: "hook:guild.send",
  args: {
    subject: {
      _tag: "Message",
      message: "f-000010",
      messageKind: "ask-brief",
      ...(origin !== undefined ? { origin } : {}),
    },
    case: { id: "c-000001", protocol },
    toRole: "user",
    seat: { id: "s-000001", role: "user", labels: {} },
    rendered: "# Brief\n\nUrgency: normal",
  },
});
const configCheck = (hookExport: string) =>
  call({
    type: "call",
    id: "cfg-1",
    point: "input:guild.config-check",
    args: {
      stepIndex: 0,
      input: { kind: "guild.config-check" },
      scenarioConfig: testConfig({
        sendHook: {
          module: repoRelativePath("scenarios/config/lead-only-send-hook.ts"),
          export: hookExport,
        },
      }).raw,
    },
  });
const BRIEF_DENIED = {
  type: "answer",
  id: "h-origin",
  value: { allow: false, reason: p.BRIEF_ORIGIN_DENY_REASON },
};
const readTrailEntities = (trailPath: string) =>
  withTrail(trailPath, (trail) => {
    let caseId = "";
    const seats = new Map<string, string>();
    for (const row of SeatRows.run(trail)) {
      const obj: unknown = JSON.parse(row.payload);
      if (typeof obj !== "object" || obj === null) continue;
      if (row.kind === "case-opened" && caseId === "") caseId = String(Reflect.get(obj, "case_id"));
      else if (row.kind === "seat-bound")
        seats.set(String(Reflect.get(obj, "role")), String(Reflect.get(obj, "seat_id")));
    }
    return { caseId, seats };
  });

describe("send hook wire codecs, installation hook:guild.send, and PLUGIN_REQUIRED draft gate (Story 39)", () => {
  const story39 = buildMessagesScenarios().find(
    (item) => item.scenario.id === "guild/story-39-send-hook-withholds",
  )?.scenario;

  it("matches every vector field-for-field and rejects every malformed verdict in std-send-hook-vectors.json", () => {
    const vecFile = path.join(
      resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT }),
      "examples",
      "std-send-hook-vectors.json",
    );
    const fixture = Schema.decodeUnknownSync(VectorsSchema)(
      JSON.parse(readFileSync(vecFile, "utf8")),
    );

    for (const vec of fixture.vectors) {
      const decArgs = decodeSendHookArgsWire(vec.args);
      const decVerdict = decodeSendVerdictWire(vec.verdict);
      expect(Result.isSuccess(decArgs), vec.name).toBe(true);
      expect(Result.isSuccess(decVerdict), vec.name).toBe(true);
      if (Result.isFailure(decArgs) || Result.isFailure(decVerdict)) continue;

      const reEncoded = toWire(
        decVerdict.success.allow
          ? { _tag: "Allow" }
          : { _tag: "Deny", reason: decVerdict.success.reason },
      );
      expect(Result.isSuccess(reEncoded), vec.name).toBe(true);
      if (Result.isSuccess(reEncoded))
        expect(canonicalJcs(reEncoded.success)).toBe(canonicalJcs(vec.verdict));

      const args = decArgs.success;
      expect(Result.isSuccess(toTeam(args)), vec.name).toBe(args.toRole !== "owner");
      const guildArgs = {
        ...args,
        toRole: args.toRole === "owner" ? "reviewer" : args.toRole,
        seat: { ...args.seat, role: args.seat.role === "owner" ? "reviewer" : args.seat.role },
      };
      const mapped = toTeam(guildArgs);
      expect(Result.isSuccess(mapped), `${vec.name} mapped`).toBe(true);
      if (Result.isSuccess(mapped)) {
        const expectedSubject =
          guildArgs.subject["_tag"] === "Message"
            ? {
                _tag: "Message",
                messageKind: guildArgs.subject.messageKind,
                ...(guildArgs.subject.origin !== undefined
                  ? { origin: guildArgs.subject.origin }
                  : {}),
              }
            : { _tag: "Draft", shape: guildArgs.subject.shape };
        expect(mapped.success, vec.name).toStrictEqual({
          subject: expectedSubject,
          case: {
            id: guildArgs.case.id,
            protocol: guildArgs.case.protocol,
            ...(guildArgs.case.project !== undefined ? { project: guildArgs.case.project } : {}),
            ...(guildArgs.case.scope !== undefined ? { scope: guildArgs.case.scope } : {}),
          },
          toRole: guildArgs.toRole,
          seat: { id: guildArgs.seat.id, role: guildArgs.seat.role, labels: guildArgs.seat.labels },
          rendered: guildArgs.rendered,
        });
      }
    }
    expect(
      Result.isFailure(
        decodeSendHookArgsWire({
          subject: {
            _tag: "Draft",
            shape: "outcome-answer",
            origin: { _tag: "Step", step: "brief-clear" },
          },
          case: { id: "c-000001", protocol: "outcome" },
          toRole: "lead",
          seat: { id: "s-000001", role: "lead", labels: {} },
          rendered: "{}",
        }),
      ),
    ).toBe(true);
    expect(
      Result.isFailure(
        decodeSendHookArgsWire({
          subject: {
            _tag: "Message",
            message: "f-000001",
            messageKind: "ask-brief",
            origin: { _tag: "Step", step: "brief-clear", extra: 1 },
          },
          case: { id: "c-000001", protocol: "conversation" },
          toRole: "user",
          seat: { id: "s-000001", role: "user", labels: {} },
          rendered: "hi",
        }),
      ),
    ).toBe(true);
    const nonGuildOrigin = decodeSendHookArgsWire({
      subject: {
        _tag: "Message",
        message: "f-000001",
        messageKind: "ask-brief",
        origin: { _tag: "Seat", seat: "s-000002", role: "owner" },
      },
      case: { id: "c-000001", protocol: "conversation" },
      toRole: "user",
      seat: { id: "s-000001", role: "user", labels: {} },
      rendered: "hi",
    });
    expect(Result.isSuccess(nonGuildOrigin)).toBe(true);
    if (Result.isSuccess(nonGuildOrigin)) {
      expect(Result.isFailure(toTeam(nonGuildOrigin.success))).toBe(true);
    }
    for (const bad of fixture.malformedVerdicts)
      expect(Result.isFailure(decodeSendVerdictWire(bad)), JSON.stringify(bad)).toBe(true);
    expect(Result.isFailure(toWire({ _tag: "Deny", reason: "" }))).toBe(true);
  });

  it("answers hook:guild.send with the built-in brief-origin policy composed with the team hook", () => {
    expect(call(sendCall("reviewer"))).toEqual({
      type: "answer",
      id: "h-1",
      value: { allow: true },
    });
    expect(call(directBriefCall("conversation", { _tag: "Step", step: "brief-clear" }))).toEqual({
      type: "answer",
      id: "h-origin",
      value: { allow: true },
    });
    for (const denied of [
      directBriefCall("conversation", { _tag: "Seat", seat: "s-000002", role: "chief-of-staff" }),
      directBriefCall("outcome", { _tag: "Step", step: "brief-clear" }),
      directBriefCall("conversation"),
    ])
      expect(call(denied)).toEqual(BRIEF_DENIED);

    expect(configCheck("missingHookExport")).toMatchObject({ type: "answer" });
    expect(call(sendCall("reviewer"))).toMatchObject({
      type: "error",
      id: "h-1",
      code: "MISSING_HOOK_EXPORT",
    });

    expect(configCheck("restrictBetaToLead")).toMatchObject({ type: "answer" });
    expect(call(sendCall("reviewer"))).toEqual({
      type: "answer",
      id: "h-1",
      value: { allow: false, reason: "beta project text may only reach lead seats" },
    });
    expect(call(sendCall("lead"))).toEqual({ type: "answer", id: "h-1", value: { allow: true } });
    expect(
      call(directBriefCall("conversation", { _tag: "Seat", seat: "s-000002", role: "lead" })),
    ).toEqual(BRIEF_DENIED);
  });

  it("fails Story 39 without the guild installation and gates fresh-process drafts on it", () => {
    expect(story39).toBeDefined();
    if (story39 === undefined) return;

    const dir = mkdtempSync(path.join(tmpdir(), "telar-t6-send-hook-"));
    try {
      const s39Path = path.join(dir, "story-39.scenario.json");
      writeFileSync(s39Path, JSON.stringify(story39));

      const noPlugin = telar(["scenario", "run", s39Path], REPO_ROOT);
      expect(noPlugin.exitCode).toBe(2);
      expect(noPlugin.stderr).toContain("UNSUPPORTED");
      expect(noPlugin.stderr).toContain("spec.hooks.send [hook:guild.send]");

      const leadRole = role("lead", { view: "all" });
      const reviewerRole = role("reviewer", { view: "all" });
      const opsClass = defineClass("ops", { authorized: [leadRole] });
      const reviewAnswer = contract("a", { note: t.string({ nonEmpty: true }) });
      const reviewProto = defineProtocol("review", {
        states: ["open", "done"],
        start: "open",
        final: ["done"],
        data: fields({ project: t.string({ nonEmpty: true }) }),
        dataName: "d",
        steps: [
          step("finish", {
            from: "open",
            to: "done",
            needs: [answer([leadRole, reviewerRole], reviewAnswer)],
          }),
        ],
      });
      const draftSpec = compile(
        installation({
          name: "draft-gate-probe",
          governedBy: opsClass,
          roles: [leadRole, reviewerRole],
          classes: [opsClass],
          root: reviewProto,
          protocols: [reviewProto],
          roster: {
            seating: { lead: { provider: "provider-a", model: "model-v1", effort: "medium" } },
            caps: { "account-a": 0.9 },
          },
          hooks: { send: "guild.send" },
        }),
      );
      const draftScPath = path.join(dir, "draft-gate.scenario.json");
      const trailPath = path.join(dir, "trail.sqlite");
      writeFileSync(
        draftScPath,
        JSON.stringify(
          scenario({
            id: scenarioId("t6/fresh-draft-gate"),
            title: "Fresh draft gate",
            spec: draftSpec,
          })
            .open("$c1", { protocol: "review", scope: "beta", data: { project: "beta" } })
            .bindSeat("$lead", { binding: "scope", role: "lead", scope: "beta" })
            .bindSeat("$reviewer", { binding: "all", role: "reviewer" })
            .build(),
        ),
      );
      const runRes = telar(["scenario", "run", "--trail", trailPath, draftScPath]);
      expect(runRes.exitCode, runRes.stderr).toBe(0);

      const { caseId, seats } = readTrailEntities(trailPath);
      const allowedOut = path.join(dir, "lead.draft.json");
      const draft = (seat: string, out: string, cwd?: string) =>
        telar(["draft", "--trail", trailPath, "--case", caseId, "--seat", seat, "--out", out], cwd);

      const refused = draft(seats.get("lead") ?? "", allowedOut, REPO_ROOT);
      expect(refused.exitCode).not.toBe(0);
      expect(refused.stderr).toContain("PLUGIN_REQUIRED");
      expect(existsSync(allowedOut)).toBe(false);

      const allowed = draft(seats.get("lead") ?? "", allowedOut);
      expect(allowed.exitCode, allowed.stderr).toBe(0);
      expect(existsSync(allowedOut)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
