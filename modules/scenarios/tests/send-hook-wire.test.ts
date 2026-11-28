import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const VectorsSchema = Schema.Struct({
  vectors: Schema.NonEmptyArray(
    Schema.Struct({
      name: Schema.NonEmptyString,
      args: Schema.Unknown,
      verdict: Schema.Unknown,
    }),
  ),
  malformedVerdicts: Schema.NonEmptyArray(Schema.Unknown),
});
const SeatRows = defineQuery({
  name: "seats-and-cases",
  version: 1,
  sql: "SELECT kind, payload FROM facts WHERE kind IN ('case-opened', 'seat-bound') ORDER BY seq ASC",
  row: Schema.Struct({ kind: Schema.NonEmptyString, payload: Schema.NonEmptyString }),
});

function readTrailEntities(trailPath: string): {
  readonly caseId: string;
  readonly seatsByRole: ReadonlyMap<string, string>;
} {
  return withTrail(trailPath, (trail) => {
    let caseId = "";
    const seatsByRole = new Map<string, string>();
    for (const row of SeatRows.run(trail)) {
      const parsed: unknown = JSON.parse(row.payload);
      if (typeof parsed !== "object" || parsed === null) continue;
      if (row.kind === "case-opened" && caseId === "") {
        const id: unknown = Reflect.get(parsed, "case_id");
        if (typeof id === "string") caseId = id;
      } else if (row.kind === "seat-bound") {
        const role: unknown = Reflect.get(parsed, "role");
        const id: unknown = Reflect.get(parsed, "seat_id");
        if (typeof role === "string" && typeof id === "string") seatsByRole.set(role, id);
      }
    }
    return { caseId, seatsByRole };
  });
}

describe("send hook wire codecs, plugin fill, PLUGIN_REQUIRED, and fresh-process draft gate (Story 39)", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("matches every vector and rejects every malformed verdict in pinned std-send-hook-vectors.json", () => {
    const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
    const raw: unknown = JSON.parse(
      readFileSync(path.join(designDir, "examples", "std-send-hook-vectors.json"), "utf8"),
    );
    const fixture = Schema.decodeUnknownSync(VectorsSchema)(raw);

    for (const vec of fixture.vectors) {
      const decodedArgs = decodeSendHookArgsWire(vec.args);
      expect(Result.isSuccess(decodedArgs), vec.name).toBe(true);
      const decodedVerdict = decodeSendVerdictWire(vec.verdict);
      expect(Result.isSuccess(decodedVerdict), vec.name).toBe(true);
      if (Result.isFailure(decodedArgs) || Result.isFailure(decodedVerdict)) continue;

      const teamVerdict = decodedVerdict.success.allow
        ? ({ _tag: "Allow" } as const)
        : ({ _tag: "Deny", reason: decodedVerdict.success.reason } as const);
      const reEncoded = toWire(teamVerdict);
      expect(Result.isSuccess(reEncoded), vec.name).toBe(true);
      if (Result.isSuccess(reEncoded)) {
        expect(canonicalJcs(reEncoded.success)).toBe(canonicalJcs(vec.verdict));
      }

      const teamInput = toTeam(decodedArgs.success);
      if (decodedArgs.success.toRole === "owner") {
        expect(Result.isFailure(teamInput), vec.name).toBe(true);
      } else {
        expect(Result.isSuccess(teamInput), vec.name).toBe(true);
      }
    }

    for (const bad of fixture.malformedVerdicts) {
      expect(Result.isFailure(decodeSendVerdictWire(bad)), JSON.stringify(bad)).toBe(true);
    }
    expect(Result.isFailure(toWire({ _tag: "Deny", reason: "" }))).toBe(true);
  });

  it("returns an error frame when config.sendHook.export is missing from the module", async () => {
    const admitted = testConfig({
      sendHook: {
        module: repoRelativePath("scenarios/config/lead-only-send-hook.ts"),
        export: "missingHookExport",
      },
    });
    const state: PluginRuntimeState = { admittedConfig: admitted };
    const call = JSON.stringify({
      type: "call",
      id: "h-missing",
      point: "hook:guild.send",
      args: {
        subject: { _tag: "Draft", shape: "outcome-answer" },
        case: { id: "c-000001", protocol: "outcome", project: "beta", scope: "beta" },
        toRole: "reviewer",
        seat: { id: "s-000001", role: "reviewer", labels: {} },
        rendered: '{"format":"telar.draft/1"}',
      },
    });
    const reply: unknown = JSON.parse(
      await handleStdioCallLineAsync(call, state, { repoRoot: REPO_ROOT }),
    );
    expect(reply).toMatchObject({
      type: "error",
      id: "h-missing",
      code: "MISSING_HOOK_EXPORT",
    });
  });

  it("fails Story 39 with PLUGIN_REQUIRED without --plugin or when plugin omits hook:guild.send, and gates fresh-process drafts", () => {
    const story39 = GENERATED_SCENARIO_PACKS.flatMap((pack) => pack.build()).find(
      (item) => item.scenario.id === "guild/story-39-send-hook-withholds",
    )?.scenario;
    expect(story39).toBeDefined();
    if (story39 === undefined) return;

    const dir = mkdtempSync(path.join(tmpdir(), "telar-t6-send-hook-"));
    try {
      const s39Path = path.join(dir, "story-39.scenario.json");
      writeFileSync(s39Path, JSON.stringify(story39));

      const noPlugin = invokeTelar(bin, ["scenario", "run", s39Path], { cwd: REPO_ROOT });
      expect(noPlugin.exitCode).toBe(2);
      expect(noPlugin.stderr).toContain("UNSUPPORTED");
      expect(noPlugin.stderr).toContain("spec.hooks.send [hook:guild.send]");

      const noHookScript =
        `printf '%s\\n' '{"type":"declare","v":1,"name":"no-hook","fills":["input:guild.config-check"]}'; ` +
        `while IFS= read -r _; do :; done`;
      const omittingHook = invokeTelar(
        bin,
        [
          "scenario",
          "run",
          "--plugin",
          "guild",
          "--exec",
          "/bin/sh",
          "--arg",
          "-c",
          "--arg",
          noHookScript,
          "--",
          s39Path,
        ],
        { cwd: REPO_ROOT },
      );
      expect(omittingHook.exitCode).not.toBe(0);
      expect(omittingHook.stderr).toContain(
        "hooks.send (guild.send) requires --plugin guild: the plugin does not fill hook:guild.send",
      );

      const cfgPath = path.join(dir, "config.json");
      writeFileSync(cfgPath, JSON.stringify(story39.config));
      const pluginWithCfg = [
        "--plugin",
        "guild",
        "--exec",
        process.execPath,
        "--arg",
        "scripts/guild-config-plugin.ts",
        "--arg",
        "--config",
        "--arg",
        cfgPath,
      ];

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
      const draftScenario = scenario({
        id: scenarioId("t6/fresh-draft-gate"),
        title: "Open beta case with lead and reviewer debts for fresh-process draft gating",
        spec: draftSpec,
      })
        .open("$c1", { protocol: "review", scope: "beta", data: { project: "beta" } })
        .bindSeat("$lead", { binding: "scope", role: "lead", scope: "beta" })
        .bindSeat("$reviewer", { binding: "all", role: "reviewer" })
        .build();

      const draftScPath = path.join(dir, "draft-gate.scenario.json");
      const trailPath = path.join(dir, "trail.sqlite");
      writeFileSync(draftScPath, JSON.stringify(draftScenario));
      const runRes = invokeTelar(
        bin,
        ["scenario", "run", "--trail", trailPath, ...pluginWithCfg, "--", draftScPath],
        { cwd: REPO_ROOT },
      );
      expect(runRes.exitCode, runRes.stderr).toBe(0);

      const { caseId, seatsByRole } = readTrailEntities(trailPath);
      const reviewerSeat = seatsByRole.get("reviewer") ?? "";
      const leadSeat = seatsByRole.get("lead") ?? "";
      const deniedOut = path.join(dir, "reviewer.draft.json");
      const allowedOut = path.join(dir, "lead.draft.json");

      const draftNoPlugin = invokeTelar(
        bin,
        ["draft", "--trail", trailPath, "--case", caseId, "--seat", leadSeat, "--out", allowedOut],
        { cwd: REPO_ROOT },
      );
      expect(draftNoPlugin.exitCode).not.toBe(0);
      expect(draftNoPlugin.stderr).toContain("PLUGIN_REQUIRED");
      expect(existsSync(allowedOut)).toBe(false);

      const draftOmittingHook = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          caseId,
          "--seat",
          leadSeat,
          "--out",
          allowedOut,
          "--plugin",
          "guild",
          "--exec",
          "/bin/sh",
          "--arg",
          "-c",
          "--arg",
          noHookScript,
        ],
        { cwd: REPO_ROOT },
      );
      expect(draftOmittingHook.exitCode).not.toBe(0);
      expect(draftOmittingHook.stderr).toContain("PLUGIN_REQUIRED");
      expect(existsSync(allowedOut)).toBe(false);

      const deniedDraft = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          caseId,
          "--seat",
          reviewerSeat,
          "--out",
          deniedOut,
          ...pluginWithCfg,
        ],
        { cwd: REPO_ROOT },
      );
      expect(deniedDraft.exitCode).not.toBe(0);
      expect(deniedDraft.stderr).toContain("SEND_DENIED");
      expect(existsSync(deniedOut)).toBe(false);

      const allowedDraft = invokeTelar(
        bin,
        [
          "draft",
          "--trail",
          trailPath,
          "--case",
          caseId,
          "--seat",
          leadSeat,
          "--out",
          allowedOut,
          ...pluginWithCfg,
        ],
        { cwd: REPO_ROOT },
      );
      expect(allowedDraft.exitCode, allowedDraft.stderr).toBe(0);
      expect(existsSync(allowedOut)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
