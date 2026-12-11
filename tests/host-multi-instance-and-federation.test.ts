import { chmodSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { parseStatusView, readTrailSeats } from "./lib/trail-seats.ts";
import {
  INSTALL_DIR,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  refusalOf,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-multi-instance-and-federation-");

describe("guild host: multi-instance --all and federated delegation", () => {
  const multiInstanceChecked = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "multi-instance-native");
    const home = path.join(root, "home");
    const alphaDir = path.join(root, "alpha");
    const betaDir = path.join(root, "beta");
    const binDir = path.join(root, "bin");
    const stateFile = path.join(root, "bb-state.txt");
    mkdirSync(home, { recursive: true });
    mkdirSync(alphaDir, { recursive: true });
    mkdirSync(betaDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const now = new Date();
    const utcDayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const yesterdayStart = utcDayStartMs - 3_605_000;
    const yesterdayEnd = utcDayStartMs - 3_600_000;
    const todayStart = utcDayStartMs + 55_000;
    const todayEnd = utcDayStartMs + 60_000;

    const alphaLogFile = path.join(root, "alpha-log.json");
    const betaLogFile = path.join(root, "beta-log.json");
    writeFileSync(
      alphaLogFile,
      JSON.stringify([
        {
          id: "a1",
          seq: 1,
          type: "turn/started",
          threadId: "thread-alpha",
          createdAt: yesterdayStart,
          scope: { kind: "turn", turnId: "turn-yest" },
        },
        {
          id: "a2",
          seq: 2,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-alpha",
          createdAt: yesterdayEnd - 100,
          scope: { kind: "turn", turnId: "turn-yest" },
          data: {
            contextWindowUsage: {
              usedTokens: 10000,
              cost: { amount: 1.5, currency: "USD" },
            },
          },
        },
        {
          id: "a3",
          seq: 3,
          type: "turn/completed",
          threadId: "thread-alpha",
          createdAt: yesterdayEnd,
          scope: { kind: "turn", turnId: "turn-yest" },
          // Its turn/usage matches its snapshot, so turn-today's delta is its own.
          data: { status: "completed", usage: { costUsd: 1.5 } },
        },
        {
          id: "a4",
          seq: 4,
          type: "turn/started",
          threadId: "thread-alpha",
          createdAt: todayStart,
          scope: { kind: "turn", turnId: "turn-today" },
        },
        {
          id: "a5",
          seq: 5,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-alpha",
          createdAt: todayEnd - 100,
          scope: { kind: "turn", turnId: "turn-today" },
          data: {
            contextWindowUsage: {
              usedTokens: 15000,
              cost: { amount: 2.25, currency: "USD" },
            },
          },
        },
        {
          id: "a6",
          seq: 6,
          type: "turn/completed",
          threadId: "thread-alpha",
          createdAt: todayEnd,
          scope: { kind: "turn", turnId: "turn-today" },
        },
      ]),
      "utf8",
    );
    writeFileSync(
      betaLogFile,
      JSON.stringify([
        {
          id: "b1",
          seq: 1,
          type: "turn/started",
          threadId: "thread-beta",
          createdAt: todayStart,
          scope: { kind: "turn", turnId: "turn-b-today" },
        },
        {
          id: "b2",
          seq: 2,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-beta",
          createdAt: todayEnd - 100,
          scope: { kind: "turn", turnId: "turn-b-today" },
          data: {
            contextWindowUsage: {
              usedTokens: 4000,
              cost: { amount: 0.4, currency: "USD" },
            },
          },
        },
        {
          id: "b3",
          seq: 3,
          type: "turn/completed",
          threadId: "thread-beta",
          createdAt: todayEnd,
          scope: { kind: "turn", turnId: "turn-b-today" },
        },
      ]),
      "utf8",
    );
    writeFileSync(stateFile, "active", "utf8");

    const fakeBb = path.join(binDir, "bb");
    writeFileSync(
      fakeBb,
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(stateFile)}
ALPHA_LOG=${JSON.stringify(alphaLogFile)}
BETA_LOG=${JSON.stringify(betaLogFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_multi_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    case "\${TELAR_SEAT:-}" in
      alpha/*) printf '{"id":"thread-alpha"}\\n' ;;
      beta/*) printf '{"id":"thread-beta"}\\n' ;;
      *) printf '{"id":"thread-other"}\\n' ;;
    esac
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_multi_1","environmentId":"env_1","providerId":"acp-antigravity","title":"seat","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":%s,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" ${String(yesterdayStart)} ${String(todayEnd)} "$st"
    ;;
  "thread log")
    if [ "\${3:-}" = "thread-alpha" ]; then
      cat "$ALPHA_LOG"
    else
      cat "$BETA_LOG"
    fi
    printf '\\n'
    ;;
  "thread tell"|"thread archive"|"thread stop")
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(fakeBb, 0o755);
    const env = { PATH: `${binDir}:/usr/bin:/bin` };

    const seating = {
      runner: "guild/runner/bb/1",
      roles: {
        user: { manual: true },
        architect: { manual: true },
        lead: { manual: true },
        builder: { manual: true },
        reviewer: { manual: true },
      },
    } as const;

    writeFileSync(
      path.join(alphaDir, "telar.config.ts"),
      teamConfigSource({
        name: "alpha",
        areas: [{ id: "web" }],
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
                idealPath: "docs/ideal.md",
                docsPath: "docs",
                ci: { _tag: "NotApplicable", reason: "test fixture" },
              },
            ],
            doneWhen: "Storefront tests pass",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "Ship storefront",
            doneWhen: "Storefront passes",
            subtraction: "Remove old route",
          },
        ],
        seating,
      }),
    );

    writeFileSync(
      path.join(betaDir, "telar.config.ts"),
      teamConfigSource({
        name: "beta",
        areas: [{ id: "ops" }],
        projects: [
          {
            id: "api",
            area: "ops",
            kinds: ["docs"],
            repos: [
              {
                id: "api",
                remote: "https://example.com/acme/api.git",
                defaultBranch: "main",
                idealPath: "docs/ideal.md",
                ci: { _tag: "NotApplicable", reason: "test fixture" },
              },
            ],
            doneWhen: "API docs pass",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "api",
            title: "Ship API docs",
            doneWhen: "Docs pass",
            subtraction: "Remove stale guide",
          },
        ],
        seating,
      }),
    );

    for (const [instance, dir] of [
      ["alpha", alphaDir],
      ["beta", betaDir],
    ] as const) {
      const upd = await runTelar(binPath, ["update"], dir, home, env);
      expect(upd.status, upd.stderr).toBe(0);
      const chk = await runTelar(binPath, ["check"], dir, home, env);
      expect(chk.status, chk.stderr).toBe(0);
      // A new registration starts paused; only telar resume lets telar host --all run it.
      const res = await runTelar(binPath, ["resume", instance], root, home, env);
      expect(res.status, res.stderr).toBe(0);
    }
    return { root, home, env, stateFile, alphaDir, betaDir };
  });
  it("updates and checks two installations sharing one home with a fake bb recording yesterday's and today's USD", async () => {
    await multiInstanceChecked();
  });

  const multiInstanceHosted = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { root, home, env } = await multiInstanceChecked();
    // Pass 1: spawn chief-of-staff on both registered installations via telar host --all --once
    const hostAll1 = await runTelar(binPath, ["host", "--all", "--once"], root, home, env);
    expect(hostAll1.status, hostAll1.stderr).toBe(0);
    return await multiInstanceChecked();
  });
  it("spawns the chief of staff on both installations in one telar host --all pass", async () => {
    await multiInstanceHosted();
  });

  const multiInstance = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { root, home, env, stateFile } = await multiInstanceHosted();

    // Pass 2: both threads go idle and record genuine work-recorded facts (yesterday + today UTC)
    writeFileSync(stateFile, "idle", "utf8");
    const hostAll2 = await runTelar(binPath, ["host", "--all", "--once"], root, home, env);
    expect(hostAll2.status, hostAll2.stderr).toBe(0);

    // telar status --all returns both installations natively as telar.status/2 JSON
    const statusAll = await runTelar(binPath, ["status", "--all", "--json"], root, home, env);
    expect(statusAll.status, statusAll.stderr).toBe(0);
    const statusParsed: unknown = JSON.parse(statusAll.stdout);
    expect(statusParsed).toMatchObject({
      format: "telar.status/2",
      multiInstance: true,
      instances: [
        { name: "alpha", host: "stopped" },
        { name: "beta", host: "stopped" },
      ],
    });
    const cosThreadOf = (inst: string): string | undefined => {
      const state = readTrailSeats(home, inst, env);
      const cos = state.seats.find((s) => s.role === "chief-of-staff");
      return cos === undefined ? undefined : state.holders.get(cos.seat)?.["thread"];
    };
    expect(cosThreadOf("alpha")).toBe("thread-alpha");
    expect(cosThreadOf("beta")).toBe("thread-beta");

    // telar query --all vital-signs returns usd rows across both installations
    const queryAll = await runTelar(
      binPath,
      ["query", "--all", "--json", "vital-signs"],
      root,
      home,
      env,
    );
    expect(queryAll.status, queryAll.stderr).toBe(0);
    const queryParsed: unknown = JSON.parse(queryAll.stdout);
    expect(queryParsed).toMatchObject({
      view: "vital-signs",
      skipped: [],
    });
    const rows: unknown = isJsonRecord(queryParsed) ? queryParsed["rows"] : undefined;
    expect(Array.isArray(rows)).toBe(true);
    if (Array.isArray(rows)) {
      expect(rows).toContainEqual(
        expect.objectContaining({
          instance: "alpha",
          family: "costs",
          measure: "usd",
          value: 0.75,
        }),
      );
      expect(rows).toContainEqual(
        expect.objectContaining({
          instance: "beta",
          family: "costs",
          measure: "usd",
          value: 0.4,
        }),
      );
    }
    return { root, home, env };
  });
  it("runs telar status --all and telar query --all vital-signs natively across 2 installations", async () => {
    await multiInstance();
  });

  const multiCosEnv = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { root, home, env } = await multiInstance();
    // Cross-instance seat guard: chief-of-staff (view: "all") allowed, architect (view: "lineage") refused
    const alphaStatus = await runTelar(
      binPath,
      ["-i", "alpha", "status", "--json"],
      root,
      home,
      env,
    );
    expect(alphaStatus.status, alphaStatus.stderr).toBe(0);
    const alphaView = parseStatusView(alphaStatus);
    const alphaCosSeat = seatOf(alphaView, "chief-of-staff");
    const alphaArchSeat = seatOf(alphaView, "architect");

    const cosEnv = { ...env, TELAR_SEAT: `alpha/${alphaCosSeat}` };
    const cosStatusAllText = await runTelar(binPath, ["status", "--all"], root, home, cosEnv);
    expect(cosStatusAllText.status, cosStatusAllText.stderr).toBe(0);
    expect(cosStatusAllText.stdout).toContain("alpha");
    expect(cosStatusAllText.stdout).toContain("beta");
    const cosStatusAll = await runTelar(binPath, ["status", "--all", "--json"], root, home, cosEnv);
    expect(cosStatusAll.status, cosStatusAll.stderr).toBe(0);
    const cosQueryAll = await runTelar(
      binPath,
      ["query", "--all", "vital-signs"],
      root,
      home,
      cosEnv,
    );
    expect(cosQueryAll.status, cosQueryAll.stderr).toBe(0);

    const archEnv = { ...env, TELAR_SEAT: `alpha/${alphaArchSeat}` };
    const archShow = await runTelar(binPath, ["show", "--json", "--full"], root, home, archEnv);
    expect(archShow.status, archShow.stderr).toBe(0);
    const archDoc: unknown = JSON.parse(archShow.stdout);
    const archDebts: unknown = isJsonRecord(archDoc) ? archDoc["debts"] : undefined;
    expect(Array.isArray(archDebts)).toBe(true);
    if (Array.isArray(archDebts)) {
      const firstDebt: unknown = archDebts[0];
      expect(firstDebt).toMatchObject({ protocol: "outcome" });
      const debtCaseId =
        isJsonRecord(firstDebt) && typeof firstDebt["case"] === "string" ? firstDebt["case"] : "";
      expect(debtCaseId).not.toBe("");
      const archCase = await runTelar(
        binPath,
        ["case", debtCaseId, "--data", "--json"],
        root,
        home,
        archEnv,
      );
      expect(archCase.status, archCase.stderr).toBe(0);
      const archCaseDoc: unknown = JSON.parse(archCase.stdout);
      const archCaseData =
        isJsonRecord(archCaseDoc) && isJsonRecord(archCaseDoc["data"])
          ? archCaseDoc["data"]
          : undefined;
      expect(archCaseData).toMatchObject({
        project: "storefront",
        docsPaths: [{ repo: "storefront", docsPath: "docs" }],
      });
    }
    const archDenied = await runTelar(
      binPath,
      ["query", "--all", "vital-signs"],
      root,
      home,
      archEnv,
    );
    expect(archDenied.status).not.toBe(0);
    expect(refusalOf(archDenied)?.code).toBe("SEAT_VIEW_REFUSED");
    return cosEnv;
  });
  it("allows the chief of staff and refuses the architect across installations", async () => {
    await multiCosEnv();
  });

  it("pauses and resumes an installation from the chief of staff and replays both trails", async () => {
    const binPath = inject("telarBin");
    const { root, home, env } = await multiInstance();
    const cosEnv = await multiCosEnv();
    // pause / resume from chief-of-staff reflects in telar status --all
    const paused = await runTelar(binPath, ["pause", "beta"], root, home, cosEnv);
    expect(paused.status, paused.stderr).toBe(0);
    expect(paused.stdout.trim()).toBe("PAUSED beta");
    const statusPaused = await runTelar(binPath, ["status", "--all", "--json"], root, home, env);
    expect(statusPaused.status, statusPaused.stderr).toBe(0);
    expect(JSON.parse(statusPaused.stdout)).toMatchObject({
      instances: [
        { name: "alpha", host: "stopped" },
        { name: "beta", host: "paused" },
      ],
    });
    const resumed = await runTelar(binPath, ["resume", "beta"], root, home, cosEnv);
    expect(resumed.status, resumed.stderr).toBe(0);
    expect(resumed.stdout.trim()).toBe("RESUMED beta");

    // Both trails replay cleanly with zero hand-written facts
    for (const inst of ["alpha", "beta"]) {
      const rep = await runTelar(binPath, ["-i", inst, "replay"], root, home, env);
      expect(rep.status, rep.stderr).toBe(0);
      expect(rep.stdout).toContain(`REPLAY_OK ${inst}`);
    }
  });

  const federatedHub = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "federated-wake");
    const home = path.join(root, "home");
    const [hubDir, workerDir] = [path.join(root, "hub"), path.join(root, "worker")];
    for (const d of [home, hubDir, workerDir]) mkdirSync(d, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });
    const hostOnce = async (dir: string, name: string, federation: boolean): Promise<void> => {
      writeFileSync(
        path.join(dir, "telar.config.ts"),
        teamConfigSource({
          name,
          ...(federation ? { federation: true } : {}),
          areas: [{ id: name }],
          initialCases: [{ area: name, title: `${name} topic`, question: "Track" }],
          seating: { roles: { user: { manual: true }, "chief-of-staff": { manual: true } } },
        }),
      );
      for (const cmd of [["update"], ["check"], ["host", "--once"]] as const) {
        const res = await runTelar(binPath, cmd, dir, home);
        expect(res.status, res.stderr).toBe(0);
      }
    };
    await hostOnce(hubDir, "hub", true);
    return { root, home, hubDir, workerDir, hostOnce };
  });
  it("updates, checks and hosts a federated hub installation once", async () => {
    await federatedHub();
  });

  const federatedHosted = checkpoint(async () => {
    const { root, home, hubDir, workerDir, hostOnce } = await federatedHub();
    await hostOnce(workerDir, "worker", false);
    return { root, home, hubDir, workerDir };
  });
  it("updates, checks and hosts a federated hub and a worker installation once each", async () => {
    await federatedHosted();
  });

  const federated = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { root, home, hubDir, workerDir } = await federatedHosted();
    const hubCosSeat = seatOf(
      parseStatusView(await runTelar(binPath, ["status", "--json"], hubDir, home)),
      "chief-of-staff",
    );
    const workerCosSeat = seatOf(
      parseStatusView(await runTelar(binPath, ["status", "--json"], workerDir, home)),
      "chief-of-staff",
    );
    const hubCos = { TELAR_SEAT: `hub/${hubCosSeat}` };
    const workerCos = { TELAR_SEAT: `worker/${workerCosSeat}` };
    let ansN = 0;
    const submit = (dir: string, env: Record<string, string>, caseId: string, payload: object) => {
      const f = path.join(root, `ans-${String(++ansN)}.json`);
      writeFileSync(f, JSON.stringify(payload));
      return runTelar(binPath, ["answer", caseId, f], dir, home, env);
    };
    const showJson = async (dir: string, env: Record<string, string>): Promise<unknown> =>
      JSON.parse((await runTelar(binPath, ["show", "--json", "--full"], dir, home, env)).stdout);

    // The hub chief of staff reads the area-opened message its first spawn came from
    const openedShow = await showJson(hubDir, hubCos);
    expect(openedShow).toMatchObject({ unread: [{ kind: "area-opened", read: false }] });
    const openedMsgs =
      isJsonRecord(openedShow) && Array.isArray(openedShow["unread"]) ? openedShow["unread"] : [];
    const openedId = isJsonRecord(openedMsgs[0]) ? String(openedMsgs[0]["message"]) : "";
    const readOpened = await runTelar(binPath, ["read", openedId], hubDir, home, hubCos);
    expect(readOpened.status, readOpened.stderr).toBe(0);

    // Malformed Delegate creates 0 delegation children and delivers delegation-rejected
    const badDel = await submit(hubDir, hubCos, "c-000002", {
      _tag: "Delegate",
      targetInstance: "Bad_Name",
      targetCase: "not-a-case",
      title: "Bad",
      summary: "Should not open tracker",
    });
    expect(badDel.status, badDel.stderr).toBe(0);
    const badShow = await showJson(hubDir, hubCos);
    expect(badShow).toMatchObject({
      unread: [{ kind: "delegation-rejected", read: false }],
    });
    const badMsgs =
      isJsonRecord(badShow) && Array.isArray(badShow["unread"]) ? badShow["unread"] : [];
    const badCases =
      isJsonRecord(badShow) && Array.isArray(badShow["cases"]) ? badShow["cases"] : [];
    expect(badCases.filter((c) => isJsonRecord(c) && c["protocol"] === "delegation")).toHaveLength(
      0,
    );
    const rejId = isJsonRecord(badMsgs[0]) ? String(badMsgs[0]["message"]) : "";
    const readRej = await runTelar(binPath, ["read", rejId], hubDir, home, hubCos);
    expect(readRej.status, readRej.stderr).toBe(0);
    return { home, hubDir, hubCosSeat, hubCos, workerDir, workerCos, submit, showJson };
  });
  it("rejects a malformed Delegate target on the federated hub with zero delegation children", async () => {
    await federated();
  });

  const federatedDelegated = checkpoint(async () => {
    const binPath = inject("telarBin");
    const hub = await federated();
    const { home, hubDir, hubCos, submit, showJson } = hub;
    // Valid Delegate stays quiet while worker/c-000002 is open (0 unread messages, 0 wakes)
    const okDel = await submit(hubDir, hubCos, "c-000002", {
      _tag: "Delegate",
      targetInstance: "worker",
      targetCase: "c-000002",
      title: "Worker task",
      summary: "Continue next phase",
    });
    expect(okDel.status, okDel.stderr).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], hubDir, home)).status).toBe(0);
    expect(await showJson(hubDir, hubCos)).toMatchObject({
      unread: [],
    });
    expect(
      parseStatusView(await runTelar(binPath, ["status", "--json"], hubDir, home)).unreadSeats,
    ).toEqual([]);
    return hub;
  });
  it("keeps the federated hub chief-of-staff quiet while a valid Delegate tracks an open worker case", async () => {
    await federatedDelegated();
  });

  it("wakes federated hub chief-of-staff on remote completion with zero wakes during quiet tracking", async () => {
    const binPath = inject("telarBin");
    const { home, hubDir, hubCosSeat, hubCos, workerDir, workerCos, submit, showJson } =
      await federatedDelegated();

    // Closing worker/c-000002 completes tracker and delivers 1 durable delegation-completed wake
    const closed = await submit(workerDir, workerCos, "c-000002", {
      _tag: "CloseRequest",
      reason: "Done",
    });
    expect(closed.status, closed.stderr).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], hubDir, home)).status).toBe(0);
    expect(
      parseStatusView(await runTelar(binPath, ["status", "--json"], hubDir, home)).unreadSeats,
    ).toMatchObject([{ seat: hubCosSeat, messages: [{ case: "c-000003" }] }]);
    expect(await showJson(hubDir, hubCos)).toMatchObject({
      unread: [
        {
          kind: "delegation-completed",
          read: false,
          text: 'Delegation "Worker task" (worker/c-000002) completed: Continue next phase',
        },
      ],
    });
    expect((await runTelar(binPath, ["replay"], hubDir, home)).stdout).toContain("REPLAY_OK hub");
  });
});
