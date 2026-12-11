import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  ACME_CONFIG,
  HOST_SIZE_REFERENCE,
  checkpoint,
  createHostScratch,
  idleCompactionRouting,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-compaction-and-word-");

describe("guild host: idle cache-TTL compaction and maintainer word delivery", () => {
  const rotationReopened = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "r8-f2-rotation-origin");
    mkdirSync(originDir, { recursive: true });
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
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld(scratch, "host-r8-f2-builder-rotation", [], inject("checkedRoot"));
    const seqFile = path.join(world.root, "bb-seq.txt");
    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logDir = path.join(world.root, "thread-logs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(updatedAtFile, "1796200000000", "utf8");

    const writeThreadLog = (threadId: string, events: readonly object[]) => {
      writeFileSync(path.join(logDir, `${threadId}.json`), JSON.stringify(events), "utf8");
    };
    writeThreadLog("thread-1", [
      {
        id: "e1",
        seq: 1,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: 1796200001000,
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
      {
        id: "e2",
        seq: 2,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: 1796200009000,
        scope: { kind: "turn", turnId: "t1" },
        data: {
          status: "completed",
          usage: {
            inputTokens: 100_000,
            outputTokens: 15_000,
            cacheReadTokens: 4_200_000,
            costUsd: 5.73,
            model: "claude-opus-4-6",
          },
        },
      },
    ]);
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_DIR=${JSON.stringify(logDir)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    printf 'SPAWN id=thread-%s env=%s args=%s\\n' "$n" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"id":"thread-%s"}\\n' "$n"
    ;;
  "thread tell")
    printf 'TELL id=%s env=%s args=%s\\n' "$3" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread list")
    printf 'LIST args=%s\\n' "$*" >> "$LOG"
    printf '[]\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-claude","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796200000000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$upd" "$st"
    ;;
  "thread log")
    printf 'LOG id=%s args=%s\\n' "$3" "$*" >> "$LOG"
    if [ -f "$LOG_DIR/$3.json" ]; then
      cat "$LOG_DIR/$3.json"
    else
      printf '[]'
    fi
    printf '\\n'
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
        initialCases: [
          {
            project: "storefront",
            title: "In-worktree compaction outcome",
            doneWhen: "Builder compacts cleanly on reopen without losing worktree edits",
            subtraction: "Drop redundant prompt replay.",
          },
        ],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            "chief-of-staff": { manual: true },
            architect: { manual: true },
            lead: { manual: true },
            reviewer: { manual: true },
            user: { manual: true },
            builder: { runner: "guild/runner/bb/1" },
          },
        },
        ...idleCompactionRouting("builder"),
      }),
    );

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      return runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
    };
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(res.status, res.stderr).toBe(0);
    };
    const statusView = async () => {
      const res = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };

    // Pass 1: open outcome; architect designs.
    await hostOnce();
    const archSeat = seatOf(await statusView(), "architect");
    const designed = await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Targeted compaction test change",
      removes: "Old code",
      plan: [{ title: "Edit storefront", estLines: 15 }],
      estimatedLines: 15,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    expect(designed.status, designed.stderr).toBe(0);

    // Pass 2: lead answers Go.
    await hostOnce();
    const leadSeat = seatOf(await statusView(), "lead");
    const went = await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    expect(went.status, went.stderr).toBe(0);

    // Pass 3: host spawns builder on thread-1 in its dedicated worktree.
    await hostOnce();
    const builderSeat = seatOf(await statusView(), "builder");
    const worktreeDir = path.join(
      world.home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "workspaces",
      builderSeat,
      "storefront",
    );
    expect(existsSync(worktreeDir)).toBe(true);

    // Builder creates a custom PR branch, makes a commit, and leaves an uncommitted dirty edit.
    git(worktreeDir, "checkout", "-q", "-b", "feat/custom-r8-branch");
    writeFileSync(path.join(worktreeDir, "round1.txt"), "round-1-committed\n", "utf8");
    git(worktreeDir, "add", "round1.txt");
    git(worktreeDir, "commit", "-q", "-m", "round 1 commit");
    const head1 = git(worktreeDir, "rev-parse", "HEAD");
    writeFileSync(path.join(worktreeDir, "dirty.txt"), "keep-me-across-rotation\n", "utf8");

    // Builder submits Round 1 Built and thread-1 goes idle.
    const built1 = await answerJson("c-000002", builderSeat, "built-1", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: head1,
      prodChangedLines: 15,
      totalChangedLines: 15,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 2,
    });
    expect(built1.status, built1.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796200010000", "utf8");

    // Pass 4: host polls thread-1 (idle) -> commits $5.73, opens reading.
    await hostOnce();
    const view4 = await statusView();
    const reviewerSeat = seatOf(view4, "reviewer");
    const leadShow = await runTelar(
      binPath,
      ["show", "--json", "--full"],
      world.config,
      world.home,
      {
        ...world.env,
        TELAR_SEAT: `acme/${leadSeat}`,
      },
    );
    const leadShowJson: unknown = JSON.parse(leadShow.stdout);
    const rawReadingId =
      isJsonRecord(leadShowJson) && Array.isArray(leadShowJson["cases"])
        ? leadShowJson["cases"].find(
            (c): c is Readonly<Record<string, unknown>> =>
              isJsonRecord(c) && c["protocol"] === "reading",
          )?.["case"]
        : undefined;
    const readingCaseId = typeof rawReadingId === "string" ? rawReadingId : "";
    expect(readingCaseId).not.toBe("");

    // Reviewer reopens, Lead reopens -> builder owes Round 2 fix.
    const finding = {
      title: "Edge case missing in handler",
      detail: "Empty input path throws instead of returning a typed error",
      evidence: [],
    };
    const reopened = await answerJson(readingCaseId, reviewerSeat, "rev-reopen", {
      _tag: "Reopen",
      findings: [finding],
      testFindings: [],
      priorResolutions: [],
    });
    expect(reopened.status, reopened.stderr).toBe(0);
    const leadReopen = await answerJson("c-000002", leadSeat, "lead-reopen", {
      _tag: "Reopen",
      decisions: [],
      findings: [finding],
      recheck: "reviewer",
    });
    expect(leadReopen.status, leadReopen.stderr).toBe(0);
    return {
      world,
      git,
      worktreeDir,
      builderSeat,
      updatedAtFile,
      writeThreadLog,
      answerJson,
      hostOnce,
    };
  });
  it("reopens a builder's round 1 in its custom-branch worktree through the reviewer and the lead", async () => {
    await rotationReopened();
  }, 30_000);

  it("compacts the builder's thread idle past its cache TTL across reopen rounds via telar host --once, preserving custom branch, dirty edits, cumulative USD, and REPLAY_OK", async () => {
    const binPath = inject("telarBin");
    const {
      world,
      git,
      worktreeDir,
      builderSeat,
      updatedAtFile,
      writeThreadLog,
      answerJson,
      hostOnce,
    } = await rotationReopened();
    // Pass 5: host wakes the builder idle past its cache TTL -> compacts thread-1 and tells it.
    const logBeforeCompact = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const compactSlice = readFileSync(world.logFile, "utf8").slice(logBeforeCompact.length);
    expect(compactSlice).toContain(`TELL id=thread-1 env=acme/${builderSeat}`);
    expect(compactSlice).toContain("--compact-first");
    expect(compactSlice).toMatch(
      /continuing on the same thread after compaction \(idle=\d+m>=ttl=1m\)/,
    );
    expect(compactSlice).not.toContain("SPAWN");
    expect(compactSlice).not.toContain("STOP id=thread-1");
    expect(compactSlice).not.toContain("ARCHIVE id=thread-1");

    // Custom branch, Round 1 commit, and dirty uncommitted edit are 100% preserved!
    expect(git(worktreeDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("feat/custom-r8-branch");
    expect(readFileSync(path.join(worktreeDir, "dirty.txt"), "utf8")).toBe(
      "keep-me-across-rotation\n",
    );

    // Intermediate working poll on thread-1 must NOT spawn or lose binding.
    writeFileSync(world.stateFile, "active", "utf8");
    const logBeforeWorking = readFileSync(world.logFile, "utf8");
    await hostOnce();
    expect(readFileSync(world.logFile, "utf8").slice(logBeforeWorking.length)).not.toContain(
      "SPAWN",
    );

    // The compacted thread runs Round 2 as its second turn.
    writeThreadLog("thread-1", [
      {
        id: "e1",
        seq: 1,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: 1796200001000,
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
      {
        id: "e2",
        seq: 2,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: 1796200009000,
        scope: { kind: "turn", turnId: "t1" },
        data: {
          status: "completed",
          usage: {
            inputTokens: 100_000,
            outputTokens: 15_000,
            cacheReadTokens: 4_200_000,
            costUsd: 5.73,
            model: "claude-opus-4-6",
          },
        },
      },
      {
        id: "e3",
        seq: 3,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: 1796200101000,
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
      {
        id: "e4",
        seq: 4,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: 1796200109000,
        scope: { kind: "turn", turnId: "t2" },
        data: {
          status: "completed",
          usage: {
            inputTokens: 20_000,
            outputTokens: 4_000,
            cacheReadTokens: 250_000,
            costUsd: 1.15,
            model: "claude-opus-4-6",
          },
        },
      },
    ]);

    // Builder finishes Round 2 on thread-1 -> idle poll commits $1.15 on thread-1.
    writeFileSync(path.join(worktreeDir, "round2.txt"), "round-2-fix\n", "utf8");
    git(worktreeDir, "add", "round2.txt");
    git(worktreeDir, "commit", "-q", "-m", "round 2 fix");
    const head2 = git(worktreeDir, "rev-parse", "HEAD");
    const built2 = await answerJson("c-000002", builderSeat, "built-2", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: head2,
      prodChangedLines: 10,
      totalChangedLines: 10,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 0,
    });
    expect(built2.status, built2.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796200110000", "utf8");
    await hostOnce();

    // Verify trail.sqlite kept holder.thread = thread-1 with no rotation, recorded BOTH turns' USD
    // ($5.73 + $1.15 = $6.88), and passes telar replay cleanly.
    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const boundRows = db
      .prepare(
        "SELECT json_extract(payload, '$.holder.thread') AS thread, json_extract(payload, '$.holder.rotations') AS rot FROM facts WHERE kind = 'seat-bound' AND json_extract(payload, '$.seat_id') = ? ORDER BY seq ASC",
      )
      .all(builderSeat);
    db.close();
    const lastBound = boundRows.at(-1);
    expect(lastBound?.["thread"]).toBe("thread-1");
    expect(lastBound?.["rot"]).toBeNull();

    const costs = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(costs.status, costs.stderr).toBe(0);
    const parsedCosts: unknown = JSON.parse(costs.stdout);
    const costRows = Array.isArray(parsedCosts)
      ? parsedCosts
      : isJsonRecord(parsedCosts) && Array.isArray(parsedCosts["rows"])
        ? parsedCosts["rows"]
        : [];
    const usdValues = costRows
      .filter(
        (r): r is Readonly<Record<string, unknown>> => isJsonRecord(r) && r["measure"] === "usd",
      )
      .map((r) => Number(r["value"]));
    expect(usdValues.reduce((a, b) => a + b, 0)).toBeCloseTo(6.88, 6);

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 30_000);

  it("delivers a maintainer word sent with telar send to the lead, whose owing thread continues and shows it unread", async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Word survives rotation",
      doneWhen: "The lead reads the maintainer's word",
      subtraction: "Drop stored thread ids.",
    };
    const seating = {
      runner: "guild/runner/bb/1",
      roles: {
        area: { manual: true },
        "chief-of-staff": { manual: true },
        architect: { manual: true },
        builder: { manual: true },
        reviewer: { manual: true },
        user: { manual: true },
        maintainer: { manual: true },
        lead: { runner: "guild/runner/bb/1" },
      },
    };
    const originDir = path.join(scratch, "word-rotation-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: originDir, env: gitEnv });
    execFileSync(
      "git",
      ["-c", "user.name=Guild Test", "-c", "user.email=guild@example.com"].concat([
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "initial",
      ]),
      { cwd: originDir, env: gitEnv },
    );
    const world = openingWorld(scratch, "host-word-rotation", [], inject("checkedRoot"));
    const [storefront] = ACME_CONFIG.projects;
    const repo = { ...storefront.repos[0], remote: originDir };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        projects: [{ ...storefront, repos: [repo] }],
        initialCases: [outcome],
        seating,
        ...idleCompactionRouting("lead"),
      }),
    );
    const seqFile = path.join(world.root, "bb-seq.txt");
    const logDir = path.join(world.root, "thread-logs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(
      path.join(logDir, "thread-1.json"),
      JSON.stringify([
        {
          id: "e1",
          seq: 1,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796200001000,
          scope: { kind: "turn", turnId: "t1" },
          data: {},
        },
        {
          id: "e2",
          seq: 2,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796200009000,
          scope: { kind: "turn", turnId: "t1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
LOG_DIR=${JSON.stringify(logDir)}
case "\${1:-} \${2:-}" in
  "project create") printf '{"id":"proj_fake_1"}\\n' ;;
  "thread spawn")
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    printf 'SPAWN id=thread-%s env=%s\\n' "$n" "\${TELAR_SEAT:-}" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do printf '  %s\\n' "$line" >> "$LOG"; done
    printf '{"id":"thread-%s"}\\n' "$n"
    ;;
  "thread tell")
    printf 'TELL id=%s env=%s\\n' "$3" "\${TELAR_SEAT:-}" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do printf '  %s\\n' "$line" >> "$LOG"; done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-claude","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796200000000,"updatedAt":1796200010000,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread log")
    if [ -f "$LOG_DIR/$3.json" ]; then cat "$LOG_DIR/$3.json"; else printf '[]'; fi
    printf '\\n'
    ;;
  "thread stop") printf 'STOP id=%s\\n' "$3" >> "$LOG"; printf '{"ok":true}\\n' ;;
  "thread archive") printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"; printf '{"ok":true}\\n' ;;
  *) exit 0 ;;
esac
`,
    );
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(res.status, res.stderr).toBe(0);
    };
    const statusView = async () => {
      const res = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };

    // The architect designs, so the runner-seated lead owes Go and its first thread spawns.
    await hostOnce();
    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Word survives rotation",
        removes: "Stored thread ids",
        plan: [{ title: "Send a word", estLines: 5 }],
        estimatedLines: 5,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["A word never moves a case"],
        outOfScope: [],
      }),
    );
    const archSeat = seatOf(await statusView(), "architect");
    const designed = await runTelar(
      binPath,
      ["answer", "c-000002", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);
    await hostOnce();
    const leadSeat = seatOf(await statusView(), "lead");
    expect(readFileSync(world.logFile, "utf8")).toContain(`SPAWN id=thread-1 env=acme/${leadSeat}`);

    // The maintainer sends a word while thread-1 is still working on its turn.
    const word = {
      headline: "Builder runs stopped overnight",
      context: "The runner parked the builder while two test runs were still going.",
      ask: "Restart the runs or reopen the build?",
      options: [
        { id: "restart", label: "Restart the runs", consequence: "The build resumes as it was." },
        { id: "reopen", label: "Reopen the build", consequence: "The builder starts again." },
      ],
      recommendation: { optionId: "restart", reason: "The edits are intact." },
      evidence: [],
      urgency: "normal",
    };
    const wordPath = path.join(world.root, "word.json");
    writeFileSync(wordPath, JSON.stringify({ to: "lead", kind: "word", payload: { brief: word } }));
    const sent = await runTelar(
      binPath,
      ["send", "c-000002", wordPath, "--as", "maintainer"],
      world.config,
      world.home,
      world.env,
    );
    expect(sent.status, sent.stderr).toBe(0);

    // thread-1 ends its turn owing Go and goes idle past its cache lifetime. The wake is
    // continuing, so the host tells thread-1 instead of rotating the lead.
    writeFileSync(world.stateFile, "idle", "utf8");
    const before = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const slice = readFileSync(world.logFile, "utf8").slice(before.length);
    expect(slice).toContain(`TELL id=thread-1 env=acme/${leadSeat}`);
    expect(slice).not.toContain("SPAWN id=thread-2");
    expect(slice).not.toContain("STOP id=thread-1");
    expect(slice).toMatch(/unread word f-\d+ on case c-000002/);

    const shown = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    const leadView: unknown = JSON.parse(shown.stdout);
    const messages =
      isJsonRecord(leadView) && Array.isArray(leadView["unread"]) ? leadView["unread"] : [];
    expect(messages).toEqual([
      expect.objectContaining({ kind: "word", case: "c-000002", read: false }),
    ]);
  }, 30_000);
});
