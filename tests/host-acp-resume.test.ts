import { once } from "node:events";
import { existsSync, mkdirSync, realpathSync, watch, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { call } from "../installation/installation.mjs";
import {
  TURN_USAGE,
  acpMethods,
  attachWorld,
  gate,
  heldOn,
  jsonLines,
  prepareAttachWorld,
  trailPayloads,
  trailFile,
  workspaceDirs,
  type AcpTurn,
  type AttachWorld,
} from "./lib/acp-attach-world.ts";
import { checkpoint, createHostScratch, isJsonRecord } from "./lib/host-harness.ts";

const BB = "guild/surface/bb/1";
const TERMINAL = "telar.std/surface/terminal/1";
const scratch = realpathSync(createHostScratch("host-acp-resume-"));

function startCwd(w: AttachWorld): unknown {
  return jsonLines(w.acpLog).find((e) => e["method"] === "session/new")?.["cwd"];
}

async function caseUsd(w: AttachWorld): Promise<unknown> {
  const shown = await w.telar(["case", w.caseId, "--json"]);
  const doc: unknown = JSON.parse(shown.stdout);
  return isJsonRecord(doc) && isJsonRecord(doc["cost"]) ? doc["cost"]["usd"] : undefined;
}

function processGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

// A running host keeps the trail open. The hold file is published before
// the seat-bound write, so even a coalesced journal event wakes the reader.
async function waitForHold(w: AttachWorld, seat: string): Promise<void> {
  const watcher = watch(trailFile(w) + "-wal");
  try {
    while (!existsSync(w.holdFile(seat))) await once(watcher, "change");
  } finally {
    watcher.close();
  }
}

// A world whose first host pass runs `turn`, which first connects to the returned gate.
async function runningTurnWorld(tag: string, turn: Omit<AcpTurn, "socket">) {
  const w = prepareAttachWorld(scratch, { tag, repos: 1 });
  const g = await gate(w.world.root);
  writeFileSync(
    path.join(w.world.root, "fake-acp.json"),
    JSON.stringify({ log: w.acpLog, sessionId: w.sessionId, turns: [{ ...turn, socket: g.path }] }),
  );
  const host = w.telar(["host", "--once"]);
  const prompted = await g.next();
  g.close();
  const seat = await w.currentSeat();
  w.writeResume(seat, {});
  return { w, host, prompted, seat };
}

describe("guild/runtime/acp/1 resume cwd on the built installation", () => {
  it.each([
    ["home", 0, (w: AttachWorld) => `${w.world.home}/.local/state/telar/acme/roots/home`],
    ["one-repo", 1, (w: AttachWorld, seat: string) => `${w.workspaces}/${seat}/storefront`],
    ["multi-repo", 2, (w: AttachWorld, seat: string) => `${w.workspaces}/${seat}`],
  ] as const)(
    "cwd: telar attach resumes a %s seat's session where its turns ran, with no new session or worktree",
    async (tag, repos, dir) => {
      const w = await attachWorld(scratch, {
        tag: `cwd-${tag}`,
        repos,
        resumeAsClaude: repos === 0,
      });
      const seat = w.initialSeat;
      expect(startCwd(w)).toBe(dir(w, seat));
      const [methods, dirs] = [acpMethods(w), workspaceDirs(w)];
      const out = await w.telar(["attach", seat]);
      expect(out.status, out.stdout + out.stderr).toBe(0);
      const runs = jsonLines(w.resumeLog);
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({
        argv:
          repos === 0
            ? [
                "--resume",
                w.sessionId,
                "--append-system-prompt",
                expect.stringMatching(
                  /one parallel batch .*telar show, telar query objectives, telar status --all.*Recheck affected cases.*Status first if asked\./,
                ),
              ]
            : ["--resume", w.sessionId],
        cwd: dir(w, seat),
        seat: `acme/${seat}`,
        flag: "kept",
      });
      expect(acpMethods(w)).toEqual(methods);
      expect(workspaceDirs(w)).toEqual(dirs);
    },
  );

  it("cwd: resume-cmd dispatch without the held seat fails with INVALID_INPUT", () => {
    const profile = {
      runtime: "guild/runtime/acp/1",
      account: "acct-arch",
      cfg: { executable: "fake-acp", resumeCmd: ["fake-resume", "{session}"] },
    };
    const args = { runtime: profile.runtime, profile, session: "sess-1", workspace: "/w" };
    expect(call({ type: "call", id: "acme", point: "runtime:resume-cmd", args })).toEqual({
      type: "error",
      id: "acme",
      code: "INVALID_INPUT",
      message:
        "runtime:resume-cmd needs the held seat; run telar attach with telar 6.35.0 or later",
    });
  });

  it("cwd: a profile without resumeCmd is refused with ATTACH_UNSUPPORTED and holds nothing", async () => {
    const w = await attachWorld(scratch, {
      tag: "no-resume",
      repos: 1,
      cfg: { resumeCmd: undefined },
    });
    const seat = w.initialSeat;
    const out = await w.telar(["attach", seat]);
    expect(out.status).not.toBe(0);
    expect(out.stdout).toContain("ATTACH_UNSUPPORTED");
    expect(jsonLines(w.resumeLog)).toEqual([]);
    expect(heldOn(w, seat)).toBeUndefined();
    expect(existsSync(w.holdFile(seat))).toBe(false);
  });
});

describe("guild/runtime/acp/1 attach hold on the built installation", () => {
  const held = checkpoint(async () => {
    const w = await attachWorld(scratch, {
      tag: "held",
      repos: 1,
      surfaces: { [BB]: {} },
      roleSurface: BB,
    });
    const seat = w.initialSeat;
    const g = await gate(w.world.root);
    w.writeResume(seat, { socket: g.path });
    const attach = w.telar(["attach", seat]);
    const native = await g.next();
    g.close();
    return { w, seat, attach, native, methods: acpMethods(w) };
  });
  const released = checkpoint(async () => {
    const h = await held();
    h.native.end();
    return { ...h, out: await h.attach };
  });

  it("hold: the seat is held on the trail on its role's surface while the native program runs", async () => {
    const { w, seat } = await held();
    expect(heldOn(w, seat)).toBe(BB);
    const inbox = await w.telar(["status", "--surface", BB]);
    expect(inbox.stdout).toContain(`\n  held  architect  on ${BB}\n`);
  });

  it("hold: a held seat gets no host turn and refuses a second attach with SEAT_HELD", async () => {
    const { w, seat, methods } = await held();
    expect((await w.telar(["host", "--once"])).status).toBe(0);
    expect(acpMethods(w)).toEqual(methods);
    const second = await w.telar(["attach", seat]);
    expect(second.status).not.toBe(0);
    expect(second.stdout).toContain("SEAT_HELD");
  });

  it("hold: the native program's exit releases the seat and the host continues its session", async () => {
    const { w, seat, out, methods } = await released();
    expect(out.status, out.stdout + out.stderr).toBe(0);
    expect(heldOn(w, seat)).toBeUndefined();
    expect(existsSync(w.holdFile(seat))).toBe(false);
    expect((await w.telar(["host", "--once"])).status).toBe(0);
    expect(acpMethods(w).slice(methods.length)).toContain(`session/load ${w.sessionId}`);
    expect(acpMethods(w).filter((m) => m === "session/new")).toHaveLength(1);
  });

  const charged = checkpoint(async () => {
    const w = await attachWorld(scratch, { tag: "charge", repos: 1 });
    const seat = w.initialSeat;
    mkdirSync(w.transcriptDir, { recursive: true });
    const old = {
      atMs: 1000,
      model: "model-a",
      usage: { input_tokens: 9999, output_tokens: 9999 },
    };
    writeFileSync(path.join(w.transcriptDir, `${w.sessionId}.jsonl`), `${JSON.stringify(old)}\n`);
    const works = trailPayloads(w, "work-recorded").length;
    const usdBefore = await caseUsd(w);
    return { w, works, usdBefore, out: await w.telar(["attach", seat]) };
  });

  it("hold: one attach charges only the new interactive usage, once", async () => {
    const { w, works, usdBefore, out } = await charged();
    expect(usdBefore).toBeCloseTo(0.004, 9);
    expect(out.status, out.stdout + out.stderr).toBe(0);
    const recorded = trailPayloads(w, "work-recorded");
    expect(recorded).toHaveLength(works + 1);
    expect(recorded.at(-1)).toMatchObject({
      session: w.sessionId,
      outcome: "done",
      profile: "guild/runtime/acp/1@acct-arch",
      evidence: { readings: { "tokens.input": 2000, "tokens.output": 300 } },
    });
    expect(await caseUsd(w)).toBeCloseTo(0.011, 9);
  });

  it("hold: the host continues the attached session without charging the attach again", async () => {
    const { w } = await charged();
    expect((await w.telar(["host", "--once"])).status).toBe(0);
    expect(acpMethods(w)).toContain(`session/load ${w.sessionId}`);
    expect(await caseUsd(w)).toBeCloseTo(0.015, 9);
  });

  it("hold: a seat without a session is refused with NO_SESSION and holds nothing", async () => {
    const w = await attachWorld(scratch, { tag: "no-session", repos: 1, failSession: true });
    const seat = w.initialSeat;
    const out = await w.telar(["attach", seat]);
    expect(out.status).not.toBe(0);
    expect(out.stdout).toContain(`error: ${seat} has no session (NO_SESSION)`);
    expect(jsonLines(w.resumeLog)).toEqual([]);
    expect(heldOn(w, seat)).toBeUndefined();
    expect(existsSync(w.holdFile(seat))).toBe(false);
  });

  it("hold: a native program that cannot start fails with ATTACH_FAILED, records nothing and releases", async () => {
    const w = await attachWorld(scratch, {
      tag: "no-exe",
      repos: 1,
      cfg: { resumeCmd: ["/nonexistent/fake-resume", "{session}"] },
    });
    const seat = w.initialSeat;
    const works = trailPayloads(w, "work-recorded").length;
    const out = await w.telar(["attach", seat]);
    expect(out.status).not.toBe(0);
    expect(out.stdout).toContain("ATTACH_FAILED");
    expect(trailPayloads(w, "work-recorded")).toHaveLength(works);
    expect(heldOn(w, seat)).toBeUndefined();
    expect(existsSync(w.holdFile(seat))).toBe(false);
  });

  const deadHolder = checkpoint(async () => {
    const w = await attachWorld(scratch, { tag: "dead-holder", repos: 1 });
    const seat = w.initialSeat;
    const g = await gate(w.world.root);
    w.writeResume(seat, { socket: g.path, killParent: true });
    const attach = w.telar(["attach", seat]);
    const native = await g.next();
    g.close();
    return { w, seat, native, out: await attach };
  });

  it("hold: a dead holder's live native program keeps the hold, gets no turn and refuses takeover", async () => {
    const { w, seat, out } = await deadHolder();
    expect(out.status).not.toBe(0);
    const methods = acpMethods(w);
    expect((await w.telar(["host", "--once"])).status).toBe(0);
    expect(acpMethods(w)).toEqual(methods);
    expect(heldOn(w, seat)).toBe(TERMINAL);
    expect((await w.telar(["attach", seat])).stdout).toContain("SEAT_HELD");
  });

  it("hold: once the dead holder's native program exits, the seat is released and attaches again", async () => {
    const { w, seat, native } = await deadHolder();
    native.end();
    const pid = Number(jsonLines(w.resumeLog)[0]?.["pid"]);
    while (!processGone(pid)) await new Promise((resolve) => setImmediate(resolve));
    expect((await w.telar(["host", "--once"])).status).toBe(0);
    expect(heldOn(w, seat)).toBeUndefined();
    expect(existsSync(w.holdFile(seat))).toBe(false);
    expect(await w.currentSeat()).toBe(seat);
    w.writeResume(seat, {});
    const again = await w.telar(["attach", seat]);
    expect(again.status, again.stdout + again.stderr).toBe(0);
    expect(jsonLines(w.resumeLog).map((e) => e["argv"])).toEqual([
      ["--resume", w.sessionId],
      ["--resume", w.sessionId],
    ]);
  });

  it("hold: attach waits for the running turn, then resumes its session", async () => {
    const { w, host, prompted, seat } = await runningTurnWorld("wait-turn", { usage: TURN_USAGE });
    const attach = w.telar(["attach", seat]);
    try {
      await waitForHold(w, seat);
      expect(jsonLines(w.resumeLog)).toEqual([]);
    } finally {
      prompted.end();
    }
    expect((await host).status).toBe(0);
    const out = await attach;
    expect(out.status, out.stdout + out.stderr).toBe(0);
    expect(jsonLines(w.resumeLog)[0]).toMatchObject({
      argv: ["--resume", w.sessionId],
      cwd: startCwd(w),
    });
    expect(trailPayloads(w, "work-recorded").map((p) => p["outcome"])).toEqual(["done", "done"]);
  });

  it("hold: attach --now cancels the running turn and records it as cancelled", async () => {
    const { w, host, prompted, seat } = await runningTurnWorld("now-turn", {
      waitForCancel: true,
      usage: { inputTokens: 200, outputTokens: 40 },
    });
    prompted.end();
    const out = await w.telar(["attach", seat, "--now"]);
    expect(out.status, out.stdout + out.stderr).toBe(0);
    expect((await host).status).toBe(0);
    expect(acpMethods(w)).toContain(`session/cancel ${w.sessionId}`);
    const recorded = trailPayloads(w, "work-recorded");
    expect(recorded.map((p) => p["outcome"])).toEqual(["cancelled", "done"]);
    expect(recorded[0]).toMatchObject({ evidence: { readings: { "tokens.input": 200 } } });
    expect(recorded[1]).toMatchObject({ evidence: { readings: { "tokens.input": 2000 } } });
  });
});
