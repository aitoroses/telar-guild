import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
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
import {
  GENERATED_SCENARIO_PACKS,
  invokeTelar,
  resolvePinnedTelarBin,
  scenario,
  scenarioId,
} from "../index.ts";
import {
  handleStdioCallLineAsync,
  type PluginRuntimeState,
} from "../../../scripts/guild-config-plugin.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const NE = Schema.NonEmptyString;
const VectorsSchema = Schema.Struct({
  vectors: Schema.NonEmptyArray(
    Schema.Struct({ name: NE, args: Schema.Unknown, verdict: Schema.Unknown }),
  ),
  malformedVerdicts: Schema.NonEmptyArray(Schema.Unknown),
});
const ErrorFrame = Schema.Struct({ type: Schema.Literal("error"), id: NE, code: NE, message: NE });
const SeatRows = defineQuery({
  name: "seats-and-cases",
  version: 1,
  sql: "SELECT kind, payload FROM facts WHERE kind IN ('case-opened', 'seat-bound') ORDER BY seq ASC",
  row: Schema.Struct({ kind: NE, payload: NE }),
});
const NO_HOOK = `--plugin guild --exec /bin/sh --arg -c`
  .split(" ")
  .concat([
    "--arg",
    `printf '%s\\n' '{"type":"declare","v":1,"name":"no-hook","fills":["input:guild.config-check"]}'; while IFS= read -r _; do :; done`,
  ]);
const pluginWith = (cfgPath: string) =>
  `--plugin guild --exec ${process.execPath} --arg scripts/guild-config-plugin.ts --arg --config`
    .split(" ")
    .concat(["--arg", cfgPath]);
const makeCall = (labels: Readonly<Record<string, string>>) =>
  JSON.stringify({
    type: "call",
    id: "h-1",
    point: "hook:guild.send",
    args: {
      subject: { _tag: "Draft", shape: "outcome-answer" },
      case: { id: "c-000001", protocol: "outcome", project: "beta", scope: "beta" },
      toRole: "reviewer",
      seat: { id: "s-000001", role: "reviewer", labels },
      rendered: '{"format":"telar.draft/1"}',
    },
  });
const directBriefCall = (protocol: string, origin?: unknown) =>
  JSON.stringify({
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

describe("send hook wire codecs, plugin fill, PLUGIN_REQUIRED, and fresh-process draft gate (Story 39)", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
  const story39 = GENERATED_SCENARIO_PACKS.flatMap((pack) => pack.build()).find(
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

  it("enforces strict verdicts, non-empty error frames, seat-label routing, and stderr logging", async () => {
    const runCall = async (
      module: string,
      exp: string,
      labels: Readonly<Record<string, string>> = {},
    ): Promise<unknown> => {
      const state: PluginRuntimeState = {
        admittedConfig: testConfig({ sendHook: { module: repoRelativePath(module), export: exp } }),
      };
      return JSON.parse(
        await handleStdioCallLineAsync(makeCall(labels), state, { repoRoot: REPO_ROOT }),
      );
    };
    const decodeErr = Schema.decodeUnknownSync(ErrorFrame);
    expect(
      decodeErr(await runCall("scenarios/config/lead-only-send-hook.ts", "missingHookExport")).code,
    ).toBe("MISSING_HOOK_EXPORT");

    const telarDir = path.join(REPO_ROOT, ".telar");
    mkdirSync(telarDir, { recursive: true });
    const hookDir = mkdtempSync(path.join(telarDir, "hook-n4-"));
    try {
      const modPath = path.join(hookDir, "hooks.mjs");
      const relMod = path.relative(REPO_ROOT, modPath).split(path.sep).join("/");
      writeFileSync(
        modPath,
        [
          `import * as Effect from "effect/Effect";`,
          `export const extraKeyAllow = () => Effect.succeed({ _tag: "Allow", extra: 1 });`,
          `export const emptyThrow = () => Effect.sync(() => { throw new Error(); });`,
          `export const byChannel = (i) => i.seat.labels.channel === "direct"`,
          `  ? Effect.succeed({ _tag: "Allow" }) : Effect.succeed({ _tag: "Deny", reason: "needs direct label" });`,
          `export const allowAll = () => Effect.succeed({ _tag: "Allow" });`,
          `export const logAllowLead = (i) => {`,
          `  const isBeta = i.case.project === "beta" || i.case.scope === "beta";`,
          `  return isBeta && i.seat.role !== "lead"`,
          `    ? Effect.succeed({ _tag: "Deny", reason: "beta project text may only reach lead seats" })`,
          `    : Effect.log("allowing delivery").pipe(Effect.as({ _tag: "Allow" }));`,
          `};`,
        ].join("\n"),
      );
      expect(decodeErr(await runCall(relMod, "extraKeyAllow")).code).toBe("HOOK_ERROR");
      const emptyErr = decodeErr(await runCall(relMod, "emptyThrow"));
      expect(emptyErr.code).toBe("HOOK_ERROR");
      expect(emptyErr.message.trim().length).toBeGreaterThan(0);

      expect(await runCall(relMod, "byChannel", { channel: "direct" })).toEqual({
        type: "answer",
        id: "h-1",
        value: { allow: true },
      });
      expect(await runCall(relMod, "byChannel", {})).toEqual({
        type: "answer",
        id: "h-1",
        value: { allow: false, reason: "needs direct label" },
      });

      const defaultState: PluginRuntimeState = {};
      expect(
        JSON.parse(
          await handleStdioCallLineAsync(makeCall({}), defaultState, { repoRoot: REPO_ROOT }),
        ),
      ).toEqual({ type: "answer", id: "h-1", value: { allow: true } });
      expect(
        JSON.parse(
          await handleStdioCallLineAsync(
            directBriefCall("conversation", { _tag: "Step", step: "brief-clear" }),
            defaultState,
            { repoRoot: REPO_ROOT },
          ),
        ),
      ).toEqual({ type: "answer", id: "h-origin", value: { allow: true } });
      for (const deniedCall of [
        directBriefCall("conversation", { _tag: "Seat", seat: "s-000002", role: "chief-of-staff" }),
        directBriefCall("outcome", { _tag: "Step", step: "brief-clear" }),
        directBriefCall("conversation"),
      ]) {
        expect(
          JSON.parse(
            await handleStdioCallLineAsync(deniedCall, defaultState, { repoRoot: REPO_ROOT }),
          ),
        ).toEqual({
          type: "answer",
          id: "h-origin",
          value: { allow: false, reason: p.BRIEF_ORIGIN_DENY_REASON },
        });
      }
      const permissiveTeamState: PluginRuntimeState = {
        admittedConfig: testConfig({
          sendHook: { module: repoRelativePath(relMod), export: "allowAll" },
        }),
      };
      expect(
        JSON.parse(
          await handleStdioCallLineAsync(
            directBriefCall("conversation", { _tag: "Seat", seat: "s-000002", role: "lead" }),
            permissiveTeamState,
            { repoRoot: REPO_ROOT },
          ),
        ),
      ).toEqual({
        type: "answer",
        id: "h-origin",
        value: { allow: false, reason: p.BRIEF_ORIGIN_DENY_REASON },
      });

      expect(story39).toBeDefined();
      if (story39 === undefined) return;
      const logCfg = testConfig({
        sendHook: { module: repoRelativePath(relMod), export: "logAllowLead" },
      });
      const logCfgPath = path.join(hookDir, "log-cfg.json");
      const s39Path = path.join(hookDir, "story-39.json");
      writeFileSync(logCfgPath, JSON.stringify(logCfg.raw));
      writeFileSync(s39Path, JSON.stringify(story39));
      const logRun = invokeTelar(
        bin,
        ["scenario", "run", ...pluginWith(logCfgPath), "--", s39Path],
        {
          cwd: REPO_ROOT,
        },
      );
      expect(logRun.exitCode, logRun.stderr).toBe(0);
    } finally {
      rmSync(hookDir, { recursive: true, force: true });
    }
  });

  it("fails Story 39 without --plugin or hook:guild.send and gates fresh-process drafts", () => {
    expect(story39).toBeDefined();
    if (story39 === undefined) return;

    const dir = mkdtempSync(path.join(tmpdir(), "telar-t6-send-hook-"));
    try {
      const s39Path = path.join(dir, "story-39.scenario.json");
      const cfgPath = path.join(dir, "config.json");
      writeFileSync(s39Path, JSON.stringify(story39));
      writeFileSync(cfgPath, JSON.stringify(story39.config));

      const noPlugin = invokeTelar(bin, ["scenario", "run", s39Path], { cwd: REPO_ROOT });
      expect(noPlugin.exitCode).toBe(2);
      expect(noPlugin.stderr).toContain("UNSUPPORTED");
      expect(noPlugin.stderr).toContain("spec.hooks.send [hook:guild.send]");

      const omittingHook = invokeTelar(bin, ["scenario", "run", ...NO_HOOK, "--", s39Path], {
        cwd: REPO_ROOT,
      });
      expect(omittingHook.exitCode).not.toBe(0);
      expect(omittingHook.stderr).toContain("the plugin does not fill hook:guild.send");

      const pluginCfg = pluginWith(cfgPath);
      const draftSpec = p.defineSpec({
        name: p.specName("draft-gate-probe"),
        governedBy: p.className("ops"),
        schemas: {
          d: p.structSchema({ project: { schema: p.stringSchema({ nonEmpty: true }) } }),
          a: p.structSchema({ note: { schema: p.stringSchema({ nonEmpty: true }) } }),
        },
        classes: { ops: p.classDecl({ authorizedRoles: [p.roleName("lead")] }) },
        roles: { lead: p.viewPolicy("all"), reviewer: p.viewPolicy("all") },
        root: p.protocolName("review"),
        protocols: {
          review: p.protocolDecl({
            states: [p.stateName("open"), p.stateName("done")],
            start: p.stateName("open"),
            final: [p.stateName("done")],
            data: p.schemaName("d"),
            steps: [
              p.stepDecl({
                name: p.stepName("finish"),
                from: p.stateName("open"),
                to: p.stateName("done"),
                needs: [
                  p.answerNeed([p.roleName("lead"), p.roleName("reviewer")], p.schemaName("a")),
                ],
              }),
            ],
          }),
        },
        roster: p.rosterDecl({
          seating: { lead: { provider: "provider-a", model: "model-v1", effort: "medium" } },
          caps: { "account-a": p.rosterCap(0.9) },
        }),
        hooks: { send: p.namespacedId("guild.send") },
      });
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
      const runRes = invokeTelar(
        bin,
        ["scenario", "run", "--trail", trailPath, ...pluginCfg, "--", draftScPath],
        { cwd: REPO_ROOT },
      );
      expect(runRes.exitCode, runRes.stderr).toBe(0);

      const { caseId, seats } = readTrailEntities(trailPath);
      const [deniedOut, allowedOut] = [
        path.join(dir, "rev.draft.json"),
        path.join(dir, "lead.draft.json"),
      ];
      const draft = (seat: string, out: string, extra: readonly string[] = []) =>
        invokeTelar(
          bin,
          ["draft", "--trail", trailPath, "--case", caseId, "--seat", seat, "--out", out, ...extra],
          {
            cwd: REPO_ROOT,
          },
        );

      for (const extra of [[], NO_HOOK] as const) {
        const res = draft(seats.get("lead") ?? "", allowedOut, extra);
        expect(res.exitCode).not.toBe(0);
        expect(res.stderr).toContain("PLUGIN_REQUIRED");
        expect(existsSync(allowedOut)).toBe(false);
      }
      const denied = draft(seats.get("reviewer") ?? "", deniedOut, pluginCfg);
      expect(denied.exitCode).not.toBe(0);
      expect(denied.stderr).toContain("SEND_DENIED");
      expect(existsSync(deniedOut)).toBe(false);

      const allowed = draft(seats.get("lead") ?? "", allowedOut, pluginCfg);
      expect(allowed.exitCode, allowed.stderr).toBe(0);
      expect(existsSync(allowedOut)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
