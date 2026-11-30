import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import { afterAll, describe, expect, it } from "vitest";
import { call, declare, guild, guildSpec } from "../installation/installation.mjs";
import { admitGuildConfig } from "../modules/config/index.ts";
import { canonicalJcs } from "../modules/primitives/index.ts";
import {
  BRIEF_ORIGIN_DENY_REASON,
  guildInstallation,
  validateAgainstPublishedSchema,
} from "../modules/protocols/index.ts";
import { resolvePinnedTelarBin } from "../modules/scenarios/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const INSTALL_DIR = path.join(REPO_ROOT, "installation");
const scratch = mkdtempSync(path.join(tmpdir(), "guild-telar-host-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function runTelar(
  binPath: string,
  args: readonly string[],
  cwd: string,
  home: string,
  extraEnv?: Readonly<Record<string, string>>,
) {
  return spawnSync(binPath, [...args], {
    cwd,
    encoding: "utf8",
    env: {
      PATH: "/usr/bin:/bin",
      HOME: home,
      ...extraEnv,
    },
  });
}

describe("guild installation for telar host", () => {
  it("matches the compiled team-agnostic guildInstallation spec and lock sha256", () => {
    const admitted = admitGuildConfig({
      format: "telar-guild.config/1",
      seating: {},
      accounts: [],
      areas: [],
      projects: [],
    });
    expect(Result.isSuccess(admitted)).toBe(true);
    if (Result.isFailure(admitted)) return;

    const compiled = guildInstallation(admitted.success);
    expect(canonicalJcs(guildSpec)).toBe(compiled.canonical);

    validateAgainstPublishedSchema("telar.stdio.v1.schema.json", declare);

    const lockRaw: unknown = JSON.parse(readFileSync(path.join(INSTALL_DIR, "telar.lock"), "utf8"));
    validateAgainstPublishedSchema("telar.lock.v1.schema.json", lockRaw);
    const actualSha = createHash("sha256")
      .update(readFileSync(path.join(INSTALL_DIR, "installation.mjs")))
      .digest("hex");
    expect(lockRaw).toEqual({
      format: "telar.lock/1",
      imports: [{ source: "./installation.mjs", sha256: actualSha }],
    });
  });

  it("fills hook:guild.send, check:guild.majority, and check:guild.score", () => {
    const baseHookArgs = {
      case: { id: "c-000001", protocol: "conversation" },
      toRole: "user",
      seat: { id: "s-000001", role: "user", labels: {} },
      rendered: "Brief text",
    };
    const denied = call({
      type: "call",
      id: "h1",
      point: "hook:guild.send",
      args: {
        ...baseHookArgs,
        subject: { _tag: "Message", message: "f-000001", messageKind: "ask-brief" },
      },
    });
    expect(denied).toEqual({
      type: "answer",
      id: "h1",
      value: { allow: false, reason: BRIEF_ORIGIN_DENY_REASON },
    });

    const allowed = call({
      type: "call",
      id: "h2",
      point: "hook:guild.send",
      args: {
        ...baseHookArgs,
        subject: {
          _tag: "Message",
          message: "f-000002",
          messageKind: "ask-brief",
          origin: { _tag: "Step", step: "brief-clear" },
        },
      },
    });
    expect(allowed).toEqual({ type: "answer", id: "h2", value: { allow: true } });

    const maj = call({
      type: "call",
      id: "m1",
      point: "check:guild.majority",
      args: {
        answers: [
          {
            question: "q",
            questionVersion: "v1",
            inputHash: "h",
            seat: "s-1",
            rung: 0,
            cost: 0.1,
            option: "yes",
            probability: 0.9,
          },
          {
            question: "q",
            questionVersion: "v1",
            inputHash: "h",
            seat: "s-2",
            rung: 1,
            cost: 0.1,
            option: "yes",
            probability: 0.85,
          },
        ],
        params: { quorum: 2, thresholds: [0.8, 0.8] },
        rung: 1,
        rungCount: 3,
        expect: { kind: "settle", outcome: "yes" },
      },
    });
    expect(maj).toEqual({ type: "answer", id: "m1", value: { holds: true } });

    const score = call({
      type: "call",
      id: "s1",
      point: "check:guild.score",
      args: {
        answers: [
          {
            question: "q",
            questionVersion: "v1",
            inputHash: "h",
            seat: "s-1",
            rung: 0,
            cost: 0.1,
            score: 7,
          },
          {
            question: "q",
            questionVersion: "v1",
            inputHash: "h",
            seat: "s-2",
            rung: 1,
            cost: 0.1,
            score: 8,
          },
        ],
        params: { spread: 1 },
        rung: 1,
        rungCount: 3,
        expect: { kind: "settle", outcome: "agreed" },
      },
    });
    expect(score).toEqual({ type: "answer", id: "s1", value: { holds: true } });

    const cfg = guild.config({ name: "guild" });
    expect(cfg.name).toBe("guild");
    expect(cfg.seating.roles["user"]).toEqual({ manual: true });
    expect(cfg.seating.roles["chief-of-staff"]).toEqual({ binding: "all" });
  });

  it("runs telar host --once on a scratch copy of installation/", () => {
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

    const emptyRoot = path.join(scratch, "empty-home");
    const emptyInstall = path.join(emptyRoot, "guild");
    const emptyHome = path.join(emptyRoot, "home");
    mkdirSync(emptyHome, { recursive: true });
    cpSync(INSTALL_DIR, emptyInstall, { recursive: true });

    const emptyRes = runTelar(bin.binPath, ["host", "--once"], emptyInstall, emptyHome);
    expect(emptyRes.status, emptyRes.stderr).toBe(0);
    const emptyView: unknown = JSON.parse(emptyRes.stdout);
    validateAgainstPublishedSchema("telar.show.v1.schema.json", emptyView);
    expect(emptyView).toMatchObject({
      format: "telar.show/1",
      view: "host",
      unseatedDebts: [],
      stuckSeats: [],
      endedSeats: [],
    });

    // Once the trail is initialized with the same locked installation (no --plugin flag),
    // telar host --once runs execute_pass and prints a valid telar.show/1 host view.
    const readyRoot = path.join(scratch, "ready-home");
    const readyInstall = path.join(readyRoot, "guild");
    const readyHome = path.join(readyRoot, "home");
    const trailDir = path.join(readyHome, ".local", "share", "telar", "guild");
    mkdirSync(trailDir, { recursive: true });
    cpSync(INSTALL_DIR, readyInstall, { recursive: true });

    const specPath = path.join(readyRoot, "spec.json");
    const inputsPath = path.join(readyRoot, "empty.json");
    writeFileSync(specPath, `${JSON.stringify(guildSpec)}\n`);
    writeFileSync(inputsPath, "[]\n");

    const applied = runTelar(
      bin.binPath,
      ["apply", "--trail", path.join(trailDir, "trail.sqlite"), "--spec", specPath, inputsPath],
      readyInstall,
      readyHome,
    );
    expect(applied.status, applied.stderr).toBe(0);

    const hosted = runTelar(bin.binPath, ["host", "--once"], readyInstall, readyHome);
    expect(hosted.status, hosted.stderr).toBe(0);
    const view: unknown = JSON.parse(hosted.stdout);
    validateAgainstPublishedSchema("telar.show.v1.schema.json", view);
    expect(view).toMatchObject({
      format: "telar.show/1",
      view: "host",
      unseatedDebts: [],
      stuckSeats: [],
      endedSeats: [],
    });
  });
});
