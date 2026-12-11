import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RunnerError, fakeFiles, fakeRead } from "telar/spec";
import { describe, expect, inject, it } from "vitest";
import { guild } from "../installation/installation.mjs";
import { bbRunner } from "../modules/world/index.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-quota-failover-");

describe("guild host: D2 reactive quota failover and projected-rules regression", () => {
  it("D2 Test 4: reactive quota failover preserves USD & worktree, stays sticky after cooldown, and surfaces NO_ELIGIBLE_ACCOUNT on exhaustion", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "host-d2-test-4-failover", [], inject("checkedRoot"));

    const originDir = path.join(world.root, "origin-storefront");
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
    writeFileSync(path.join(originDir, "README.md"), "# storefront\n", "utf8");
    git(originDir, "add", "README.md");
    git(originDir, "commit", "-q", "-m", "initial");

    const seqFile = path.join(world.root, "bb-seq.txt");
    const updatedAtFile = path.join(world.root, "bb-updated.txt");
    const showErrorFile = path.join(world.root, "bb-error.txt");
    const logDir = path.join(world.root, "bb-logs");
    const threadProvidersFile = path.join(world.root, "bb-providers.tsv");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(updatedAtFile, "1796400000000", "utf8");
    writeFileSync(showErrorFile, "", "utf8");
    writeFileSync(threadProvidersFile, "", "utf8");
    writeFileSync(
      path.join(logDir, "thread-1.json"),
      JSON.stringify([
        {
          id: "e1",
          seq: 1,
          type: "turn/started",
          createdAt: "2026-12-01T09:59:00.000Z",
          scope: { turnId: "t1" },
        },
        {
          id: "e2",
          seq: 2,
          type: "turn/usage",
          createdAt: "2026-12-01T09:59:30.000Z",
          scope: { turnId: "t1" },
          data: { inputTokens: 2000, outputTokens: 500, costUsd: 1.25 },
        },
        {
          id: "e3",
          seq: 3,
          type: "turn/completed",
          createdAt: "2026-12-01T09:59:40.000Z",
          scope: { turnId: "t1" },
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
UPDATED_AT=${JSON.stringify(updatedAtFile)}
ERR_FILE=${JSON.stringify(showErrorFile)}
LOG_DIR=${JSON.stringify(logDir)}
PROV_FILE=${JSON.stringify(threadProvidersFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "provider list")
    printf 'PROVIDER_LIST\\n' >> "$LOG"
    printf '[{"id":"acp-claude-1","available":true},{"id":"acp-antigravity","available":true}]\\n'
    ;;
  "thread spawn")
    n=$(( $(cat "$SEQ") + 1 ))
    printf '%s' "$n" > "$SEQ"
    id="thread-$n"
    prov="acp-claude-1"
    prev=""
    for arg in "$@"; do
      if [ "$prev" = "--provider" ]; then prov="$arg"; fi
      prev="$arg"
    done
    printf '%s\\t%s\\n' "$id" "$prov" >> "$PROV_FILE"
    cat >/dev/null
    printf 'SPAWN id=%s args=%s\\n' "$id" "$*" >> "$LOG"
    printf '{"id":"%s"}\\n' "$id"
    ;;
  "thread tell")
    cat >/dev/null
    printf 'TELL id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread list")
    printf '[]\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    err="$(cat "$ERR_FILE")"
    prov="$(awk -F'\\t' -v id="$3" '$1==id {p=$2} END {print (p ? p : "acp-claude-1")}' "$PROV_FILE")"
    if [ -n "$err" ]; then
      printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"%s","title":"acme","status":"%s","error":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796400000000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$prov" "$st" "$err" "$upd" "$st"
    else
      printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"%s","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796400000000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$prov" "$st" "$upd" "$st"
    fi
    ;;
  "thread log")
    if [ -f "$LOG_DIR/$3.json" ]; then cat "$LOG_DIR/$3.json"; else printf '[]'; fi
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

    const writeConfig = (claudeEnabled: boolean, neonEnabled: boolean) => {
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
          name: "acme",
          defaults: { maxReopenRounds: 2 },
          areas: [{ id: "web" }],
          accounts: [
            {
              id: "claude-1",
              provider: "acp-claude-1",
              defaultModel: "claude-opus-4-6",
              cap: 0.8,
              enabled: claudeEnabled,
            },
            {
              id: "neon",
              provider: "acp-antigravity",
              defaultModel: "gemini-4-neon",
              cap: 0.8,
              enabled: neonEnabled,
            },
          ],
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
              title: "Failover outcome",
              doneWhen: "Builder survives quota failover",
              subtraction: "Drop manual retries",
            },
          ],
          routing: [
            {
              match: { project: "storefront", role: "builder" },
              prefer: { account: "claude-1" },
              fallback: [{ account: "neon" }],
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
              builder: {
                runner: "guild/runner/bb/1",
                options: { failoverCooldownMs: 1200 },
              },
            },
          },
        }),
      );
    };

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

    writeConfig(true, true);
    await hostOnce();
    const archSeat = seatOf(await statusView(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Failover test design",
      removes: "Old code",
      plan: [{ title: "Edit", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusView(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });

    // Builder spawns on thread-1 (acp-claude-1) in its worktree.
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
    writeFileSync(path.join(worktreeDir, "builder-wip.txt"), "must-survive-failover\n", "utf8");

    // Thread-1 hits quota error after completing turn 1 ($1.25).
    writeFileSync(world.stateFile, "error", "utf8");
    writeFileSync(showErrorFile, "HTTP 429 quota exhausted on claude-1", "utf8");
    writeFileSync(updatedAtFile, "1796400010000", "utf8");

    const logBeforeFailover = readFileSync(world.logFile, "utf8");
    await hostOnce();
    // If poll returns idle and host wakes in a follow-up pass, run one more pass if thread-2 hasn't spawned yet.
    if (
      !readFileSync(world.logFile, "utf8")
        .slice(logBeforeFailover.length)
        .includes("SPAWN id=thread-2")
    ) {
      writeFileSync(world.stateFile, "idle", "utf8");
      writeFileSync(showErrorFile, "", "utf8");
      await hostOnce();
    }
    const failoverSlice = readFileSync(world.logFile, "utf8").slice(logBeforeFailover.length);
    expect(failoverSlice).toContain("SPAWN id=thread-2");
    expect(failoverSlice).toContain("--provider acp-antigravity");
    expect(failoverSlice).toContain(`--environment ${worktreeDir}`);
    expect(readFileSync(path.join(worktreeDir, "builder-wip.txt"), "utf8")).toBe(
      "must-survive-failover\n",
    );

    // Wait for 1.2s cooldown to expire, submit Round 1 Built and reopen -> Round 2 wake must stay sticky on neon!
    await new Promise((resolve) => setTimeout(resolve, 1350));
    const head1 = git(originDir, "rev-parse", "HEAD");
    const built1 = await answerJson("c-000002", builderSeat, "built-r1", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: head1,
      prodChangedLines: 10,
      totalChangedLines: 10,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 1,
    });
    expect(built1.status, built1.stderr).toBe(0);
    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(showErrorFile, "", "utf8");
    writeFileSync(updatedAtFile, "1796400020000", "utf8");
    await hostOnce();

    const findOpenReading = async () => {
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
      const parsed: unknown = JSON.parse(leadShow.stdout);
      const reading =
        isJsonRecord(parsed) && Array.isArray(parsed["cases"])
          ? parsed["cases"]
              .filter(
                (c): c is Readonly<Record<string, unknown>> =>
                  isJsonRecord(c) && c["protocol"] === "reading" && c["phase"] === "open",
              )
              .at(-1)?.["case"]
          : undefined;
      expect(typeof reading).toBe("string");
      return String(reading);
    };
    const reopenRound = async (roundTag: string, priorTitles: readonly string[] = []) => {
      const readingId = await findOpenReading();
      const revSeat = seatOf(await statusView(), "reviewer");
      const finding = {
        title: `Finding ${roundTag}`,
        detail: "Concrete defect requiring builder follow-up",
        evidence: [],
      };
      const rRev = await answerJson(readingId, revSeat, `rev-${roundTag}`, {
        _tag: "Reopen",
        findings: [finding],
        testFindings: [],
        priorResolutions: priorTitles.map((title) => ({
          title,
          status: "still-open",
          note: "The defect is still present",
        })),
      });
      expect(rRev.status, rRev.stderr).toBe(0);
      const rLead = await answerJson("c-000002", leadSeat, `lead-${roundTag}`, {
        _tag: "Reopen",
        decisions: [],
        findings: [finding],
        recheck: "reviewer",
      });
      expect(rLead.status, rLead.stderr).toBe(0);
    };

    await reopenRound("r1");
    const logBeforeSticky = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const stickySlice = readFileSync(world.logFile, "utf8").slice(logBeforeSticky.length);
    expect(stickySlice).toContain("TELL id=thread-2");
    expect(stickySlice).not.toContain("SPAWN");
    expect(stickySlice).not.toContain("PROVIDER_LIST");

    // Exhaust all candidates (disable both claude-1 and neon) before Round 3 wake -> surfaces NO_ELIGIBLE_ACCOUNT without deleting worktree!
    const built2 = await answerJson("c-000002", builderSeat, "built-r2", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: head1,
      prodChangedLines: 8,
      totalChangedLines: 8,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 0,
    });
    expect(built2.status, built2.stderr).toBe(0);
    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796400030000", "utf8");
    await hostOnce();
    await reopenRound("r2", ["Finding r1"]);

    writeConfig(false, false);
    const exhaustedPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    const exhaustedStatusText = await runTelar(
      binPath,
      ["status"],
      world.config,
      world.home,
      world.env,
    );
    const combinedExhausted = `${exhaustedPass.stdout}${exhaustedPass.stderr}${exhaustedStatusText.stdout}`;
    expect(combinedExhausted).toContain("NO_ELIGIBLE_ACCOUNT");
    expect(readFileSync(path.join(worktreeDir, "builder-wip.txt"), "utf8")).toBe(
      "must-survive-failover\n",
    );

    // Verify completed turn $1.25 USD was preserved and trail passes telar replay cleanly.
    const costs = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(costs.status, costs.stderr).toBe(0);
    expect(costs.stdout).toContain("1.25");

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 45_000);

  it("D2 F1 projected-rules regression: preserves allowedAreas: [] through guild.config rules projection and fails closed when area is unresolved", () => {
    const cfg = guild.config({
      name: "acme",
      areas: [{ id: "web" }, { id: "infra" }],
      accounts: [
        {
          id: "zero-areas",
          provider: "acp-zero",
          cap: 0.8,
          allowedAreas: [],
        },
        {
          id: "infra-only",
          provider: "acp-infra",
          cap: 0.8,
          allowedAreas: ["infra"],
        },
        {
          id: "global-acct",
          provider: "acp-global",
          cap: 0.8,
        },
      ],
      projects: [
        {
          id: "storefront",
          area: "web",
          kinds: ["service"],
          repos: [
            {
              id: "storefront",
              remote: "https://example.com/acme/storefront.git",
              defaultBranch: "main",
              idealPath: "storefront",
              ci: { _tag: "NotApplicable", reason: "test fixture" },
            },
          ],
          doneWhen: "tests pass",
          productionReady: false,
        },
      ],
      routing: [
        {
          match: { role: "chief-of-staff" },
          prefer: { account: "zero-areas" },
          fallback: [{ account: "infra-only" }, { account: "global-acct" }],
        },
        {
          match: { role: "maintainer" },
          prefer: { account: "zero-areas" },
        },
      ],
    });
    const projectedRules = cfg.spec?.rules;
    expect(projectedRules).toBeDefined();
    expect(projectedRules?.["accounts"]).toEqual([
      {
        id: "zero-areas",
        provider: "acp-zero",
        cap: 0.8,
        enabled: true,
        allowedAreas: [],
      },
      {
        id: "infra-only",
        provider: "acp-infra",
        cap: 0.8,
        enabled: true,
        allowedAreas: ["infra"],
      },
      {
        id: "global-acct",
        provider: "acp-global",
        cap: 0.8,
        enabled: true,
      },
    ]);

    const powers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({ rules: projectedRules }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req: { readonly args?: readonly string[] }) {
        const [g, s] = req.args ?? [];
        const at = "2026-12-01T10:00:00.000Z";
        if (g === "provider" && s === "list") {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              { id: "acp-zero", available: true },
              { id: "acp-infra", available: true },
              { id: "acp-global", available: true },
            ]),
            stderr: "",
            startedAt: at,
            endedAt: at,
          };
        }
        if (g === "thread" && s === "spawn") {
          return {
            exitCode: 0,
            stdout: '{"id":"thread-projected"}',
            stderr: "",
            startedAt: at,
            endedAt: at,
          };
        }
        return { exitCode: 0, stdout: "{}", stderr: "", startedAt: at, endedAt: at };
      },
    };

    // Multi-area chief-of-staff has unresolved area -> rejects both zero-areas (allowedAreas: []) and infra-only (restricted), picks global-acct.
    const cosWoke = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: {
          installation: "acme",
          seat: "s-cos",
          role: "chief-of-staff",
          binding: { kind: "all" },
        },
        prompt: "Hello",
        options: { project: "p1" },
      },
      powers,
    );
    expect(cosWoke.holder).toMatchObject({ account: "global-acct", provider: "acp-global" });

    // Seat routed solely to allowedAreas: [] fails closed with NO_ELIGIBLE_ACCOUNT.
    let err: unknown;
    try {
      bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: {
            installation: "acme",
            seat: "s-maint",
            role: "maintainer",
            binding: { kind: "all" },
          },
          prompt: "Audit",
          options: { project: "p1" },
        },
        powers,
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RunnerError);
    expect(err instanceof RunnerError ? err.code : undefined).toBe("NO_ELIGIBLE_ACCOUNT");
  });
});
