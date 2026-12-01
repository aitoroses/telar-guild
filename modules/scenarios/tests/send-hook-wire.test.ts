import { readFileSync } from "node:fs";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { call } from "../../../installation/installation.mjs";
import { repoRelativePath, testConfig } from "../../config/index.ts";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import * as p from "../../protocols/index.ts";
import { REPO_ROOT } from "./telar.ts";

const NE = Schema.NonEmptyString;
const VectorsSchema = Schema.Struct({
  vectors: Schema.NonEmptyArray(
    Schema.Struct({ name: NE, args: Schema.Unknown, verdict: Schema.Unknown }),
  ),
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
  it("answers every std-send-hook-vectors.json call whose roles are guild roles and refuses the rest", () => {
    const vecFile = path.join(
      resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT }),
      "examples",
      "std-send-hook-vectors.json",
    );
    const fixture = Schema.decodeUnknownSync(VectorsSchema)(
      JSON.parse(readFileSync(vecFile, "utf8")),
    );
    for (const vec of fixture.vectors) {
      const reply = call({ type: "call", id: "v", point: "hook:guild.send", args: vec.args });
      const owner = JSON.stringify(vec.args).includes('"role":"owner"');
      expect(reply, vec.name).toMatchObject(
        owner ? { type: "error", code: "INVALID_INPUT" } : { type: "answer" },
      );
      if (reply["type"] === "error")
        expect(reply["message"], vec.name).toContain("owner is not a guild role");
    }
    const nonGuildOrigin = directBriefCall("conversation", {
      _tag: "Seat",
      seat: "s-000002",
      role: "owner",
    });
    expect(call(nonGuildOrigin)).toMatchObject({
      type: "error",
      code: "INVALID_INPUT",
      message: "args.subject.origin.role: owner is not a guild role",
    });
    expect(call({ ...nonGuildOrigin, args: { ...nonGuildOrigin.args, extra: 1 } })).toMatchObject({
      type: "error",
      code: "INVALID_INPUT",
      message: "args.extra: unexpected field",
    });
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
    expect(call(directBriefCall("escalation", { _tag: "Step", step: "brief-clear" }))).toEqual({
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
