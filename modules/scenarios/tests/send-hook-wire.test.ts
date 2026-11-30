import { readFileSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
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
import { REPO_ROOT } from "./telar.ts";

const NE = Schema.NonEmptyString;
const VectorsSchema = Schema.Struct({
  vectors: Schema.NonEmptyArray(
    Schema.Struct({ name: NE, args: Schema.Unknown, verdict: Schema.Unknown }),
  ),
  malformedVerdicts: Schema.NonEmptyArray(Schema.Unknown),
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

describe("send hook wire codecs and installation hook:guild.send (Story 39)", () => {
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
});
