import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  checkpoint,
  createHostScratch,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-design-size-");

describe("guild host: design-size review, 1-turn USD, and worktree cleanup", () => {
  const b2aReviewerSeated = checkpoint(async () => {
    const binPath = inject("telarBin");
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    const originDir = path.join(scratch, "b2a-single-turn-origin");
    mkdirSync(originDir, { recursive: true });
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const outcome = {
      project: "storefront",
      title: "Large single-turn design-size review",
      doneWhen: "Design sized",
      subtraction: "Remove legacy adapter.",
    };
    const world = openingWorld(
      scratch,
      "b2a-single-turn-working-at-close",
      [],
      inject("checkedRoot"),
    );
    const claudeHome = path.join(world.root, "claude-home");
    const claudeProj = path.join(claudeHome, "projects", "-srv-b2a");
    mkdirSync(claudeProj, { recursive: true });
    writeFileSync(
      path.join(claudeProj, "b2a-sess.jsonl"),
      JSON.stringify({
        type: "assistant",
        timestamp: new Date(1796155195000).toISOString(),
        message: {
          id: "m-b2a",
          model: "claude-opus-5-5",
          usage: { input_tokens: 42_000, output_tokens: 5_100, cache_read_input_tokens: 190_000 },
        },
      }),
    );

    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const archivedAtFile = path.join(world.root, "bb-archived-at.txt");
    const logJsonPath = path.join(world.root, "bb-thread-log.json");
    writeFileSync(updatedAtFile, "1796155190000", "utf8");
    writeFileSync(archivedAtFile, "null", "utf8");
    const b2aHdr = [
      {
        id: "evt_0",
        seq: 1,
        type: "thread/identity",
        threadId: "thread-1",
        data: { providerThreadId: "b2a-sess" },
      },
      {
        id: "evt_0b",
        seq: 2,
        type: "provider.env-resolved",
        threadId: "thread-1",
        data: { env: { CLAUDE_CONFIG_DIR: claudeHome } },
      },
    ];
    writeFileSync(
      logJsonPath,
      JSON.stringify([
        ...b2aHdr,
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183000,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
      ]),
      "utf8",
    );

    const stoppedLogJson = JSON.stringify([
      ...b2aHdr,
      {
        id: "evt_1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: 1796155183000,
        scope: { kind: "turn", turnId: "turn-1" },
        data: {},
      },
      {
        id: "evt_2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: 1796155208000,
        scope: { kind: "turn", turnId: "turn-1" },
        data: { status: "interrupted" },
      },
    ]);
    const stoppedLogSrc = path.join(world.root, "bb-thread-log-stopped.json");
    writeFileSync(stoppedLogSrc, stoppedLogJson, "utf8");

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
ARCHIVED_AT=${JSON.stringify(archivedAtFile)}
LOG_JSON=${JSON.stringify(logJsonPath)}
STOPPED_JSON=${JSON.stringify(stoppedLogSrc)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf 'SPAWN env=%s\\n' "\${TELAR_SEAT:-}" >> "$LOG"
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    arch="$(cat "$ARCHIVED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-claude-primary","title":"acme","status":"%s","parentThreadId":null,"archivedAt":%s,"deletedAt":null,"createdAt":1796155180000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$arch" "$upd" "$st"
    ;;
  "thread log")
    cat "$LOG_JSON"
    printf '\\n'
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf 'idle' > "$STATE"
    printf '1796155209000' > "$UPDATED_AT"
    cp "$STOPPED_JSON" "$LOG_JSON"
    printf '{"ok":true}\\n'
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '1796155210000' > "$ARCHIVED_AT"
    printf '1796155210000' > "$UPDATED_AT"
    printf '{"ok":true}\\n'
    ;;
  "thread list")
    printf '[{"id":"thread-other"}]\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }],
        projects: [
          {
            id: "storefront",
            area: "web",
            kinds: ["service"],
            repos: [
              {
                id: "storefront",
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "storefront tests pass",
            productionReady: false,
          },
        ],
        initialCases: [outcome],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            "chief-of-staff": { manual: true },
            user: { manual: true },
            architect: { manual: true },
            lead: { manual: true },
          },
        },
      }),
    );

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    const status1 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status1.status, status1.stderr).toBe(0);
    const archSeat = seatOf(parseStatusView(status1), "architect");

    const designPath = path.join(world.root, "large-design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Rewrite storefront handlers within existing boundaries",
        removes: "Legacy handler switch",
        plan: [
          { title: "Rewrite part A", estLines: 650 },
          { title: "Rewrite part B", estLines: 550 },
        ],
        estimatedLines: 1200,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000002", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);

    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const revSeat = seatOf(parseStatusView(status2), "reviewer");
    return { world, revSeat };
  });
  it("seats the design-size reviewer on a large design (B2a)", async () => {
    await b2aReviewerSeated();
  });

  it("stops before archiving and captures 1-turn case-bound seat USD when working at close (B2a)", async () => {
    const binPath = inject("telarBin");
    const { world, revSeat } = await b2aReviewerSeated();
    const judgePath = path.join(world.root, "judge-one.json");
    writeFileSync(
      judgePath,
      JSON.stringify({
        option: "one",
        probability: 0.95,
        cost: 0.002,
        rationale: "Cohesive change; fits as one PR.",
        evidence: [
          {
            kind: "pull-request",
            id: "488",
            title: "Merged PR 488 of the same kind: 112 production lines",
          },
        ],
      }),
    );
    const judged = await runTelar(
      binPath,
      ["answer", "c-000003", judgePath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${revSeat}` },
    );
    expect(judged.status, judged.stderr).toBe(0);

    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);

    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    expect(parseStatusView(status3).seats.find((s) => s.seat === revSeat)).toBeUndefined();

    const logLines = readFileSync(world.logFile, "utf8").trim().split("\n");
    const stopIdx = logLines.indexOf("STOP id=thread-1");
    const archiveIdx = logLines.indexOf("ARCHIVE id=thread-1");
    expect(stopIdx).toBeGreaterThan(-1);
    expect(archiveIdx).toBeGreaterThan(stopIdx);

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          measure: "usd",
          value: 0.308,
          model: "claude-opus-5-5",
        }),
        expect.objectContaining({ measure: "tokens-input", value: 42000 }),
        expect.objectContaining({ measure: "tokens-output", value: 5100 }),
        expect.objectContaining({ measure: "tokens-cache-read", value: 190000 }),
      ]),
    );
  });

  const designSizeDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    const originDir = path.join(scratch, "b4-design-size-origin");
    mkdirSync(originDir, { recursive: true });
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld(scratch, "b4-design-size-worktree", [], inject("checkedRoot"));
    const seqFile = path.join(world.root, "thread-seq.txt");
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    tid="thread-$n"
    printf 'SPAWN id=%s env=%s args=%s\\n' "$tid" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    printf '{"id":"%s"}\\n' "$tid"
    ;;
  "thread tell")
    cat >/dev/null
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-test","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    const outcome = {
      project: "storefront",
      title: "Design size worktree check",
      doneWhen: "Design sized in repo checkout",
      subtraction: "Remove legacy module.",
    };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }],
        projects: [
          {
            id: "storefront",
            area: "web",
            kinds: ["service"],
            repos: [
              {
                id: "storefront",
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "storefront tests pass",
            productionReady: false,
          },
        ],
        initialCases: [outcome],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            builder: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload));
      const res = await runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stderr}`).toBe(0);
    };

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    const status1 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status1.status, status1.stderr).toBe(0);
    const archSeat = seatOf(parseStatusView(status1), "architect");

    await answerJson("c-000002", archSeat, "small-design", {
      _tag: "Design",
      decisions: [],
      summary: "Initial small design",
      removes: "Legacy helper",
      plan: [{ title: "Small change", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    return { world, answerJson, archSeat };
  });
  it("seats the architect on a local storefront repo and records its small design (B4)", async () => {
    await designSizeDesigned();
  });

  const designSizeLead = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, archSeat } = await designSizeDesigned();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const leadSeat = seatOf(parseStatusView(status2), "lead");
    const logAfterLead = readFileSync(world.logFile, "utf8");
    const leadSpawn = logAfterLead
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${leadSeat} `));
    expect(leadSpawn, logAfterLead).toBeDefined();
    const leadThread = /id=(thread-\d+)/.exec(leadSpawn ?? "")?.[1];
    expect(leadThread).toBeDefined();

    await answerJson("c-000002", leadSeat, "reopen-design", {
      _tag: "ReopenDesign",
      decisions: [],
      findings: [
        {
          title: "Include full migration",
          detail: "Cover all call sites in the design.",
          evidence: [],
        },
      ],
    });
    await answerJson("c-000002", archSeat, "large-redesign", {
      _tag: "Design",
      decisions: [],
      summary: "Full migration across storefront",
      removes: "All legacy call sites",
      plan: [
        { title: "Migrate handlers", estLines: 650 },
        { title: "Migrate tests", estLines: 550 },
      ],
      estimatedLines: 1200,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    return { world, answerJson, leadThread };
  });
  it("spawns the lead thread after the small design and records a reopened large redesign (B4)", async () => {
    await designSizeLead();
  });

  it("spawns design-size reviewer in a project worktree under lead thread and removes worktree on seat end (B4)", async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, leadThread } = await designSizeLead();
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    const revSeat = seatOf(parseStatusView(status3), "reviewer");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const revWorktree = path.join(stateRoots, "workspaces", revSeat, "storefront");
    const logAfterRev = readFileSync(world.logFile, "utf8");
    const revSpawn = logAfterRev
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${revSeat} `));
    expect(revSpawn, logAfterRev).toBeDefined();
    expect(revSpawn).toContain(`--environment ${revWorktree}`);
    expect(revSpawn).not.toContain(`--environment ${path.join(stateRoots, "home")}`);
    expect(revSpawn).toContain(`--parent-thread ${leadThread}`);
    expect(existsSync(revWorktree)).toBe(true);

    await answerJson("c-000003", revSeat, "judge-one", {
      option: "one",
      probability: 0.95,
      cost: 0.002,
      rationale: "Fits as one coherent PR.",
      evidence: [
        {
          kind: "pull-request",
          id: "488",
          title: "Merged PR 488 of the same kind: 112 production lines",
        },
      ],
    });

    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stderr).toBe(0);
    expect(existsSync(revWorktree)).toBe(false);
  });

  // A same-shape outcome designed by the architect, its chief of staff and lead to be seated.
});
