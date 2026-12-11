import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { call } from "../installation/installation.mjs";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-areas-and-topologies-");

describe("guild host: zero-initial, multi-area, and single-area topologies", () => {
  const zeroInitial = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "zero-init-origin");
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

    const world = openingWorld(scratch, "zero-initial-cases", [], inject("checkedRoot"));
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
    printf 'PROJECT_CREATE args=%s\\n' "$*" >> "$LOG"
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
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-antigravity","title":"telar acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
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
            doneWhen: "the checkout flow passes its tests",
            productionReady: false,
          },
        ],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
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
    const view1 = parseStatusView(status1);
    const cosSeat = seatOf(view1, "chief-of-staff");
    expect(view1.unseatedDebts).toEqual([]);

    const cosShow1 = await runTelar(
      binPath,
      ["show", "--json", "--full"],
      world.config,
      world.home,
      {
        ...world.env,
        TELAR_SEAT: `acme/${cosSeat}`,
      },
    );
    expect(cosShow1.status, cosShow1.stderr).toBe(0);
    expect(cosShow1.stdout).toContain("OpenTopic");
    expect(cosShow1.stdout).toContain("Order");
    expect(JSON.parse(cosShow1.stdout)).toMatchObject({
      cases: [{ case: "c-000001", protocol: "area" }],
    });

    const logAfter1 = readFileSync(world.logFile, "utf8");
    const spawnLines1 = logAfter1.split("\n").filter((l) => l.startsWith("SPAWN "));
    const cosSpawn = spawnLines1.find((l) => l.includes(`env=acme/${cosSeat} `));
    expect(cosSpawn, logAfter1).toBeDefined();
    expect(cosSpawn).not.toContain("--section");
    expect(cosSpawn).not.toContain("--parent-thread");
    const cosThread = /id=(thread-\d+)/.exec(cosSpawn ?? "")?.[1];
    expect(cosThread).toBeDefined();

    const openTopicPath = path.join(world.root, "open-topic.json");
    writeFileSync(
      openTopicPath,
      JSON.stringify({
        _tag: "OpenTopic",
        kind: "subject",
        title: "Add health endpoint",
        doneWhen: "Health endpoint returns 200",
        first: "Please add a /healthz endpoint to storefront.",
      }),
    );
    const opened = await runTelar(
      binPath,
      ["answer", "c-000001", openTopicPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(opened.status, opened.stderr).toBe(0);
    expect(opened.stdout).toContain("ANSWER_RECORDED c-000001");

    const orderPath = path.join(world.root, "order.json");
    writeFileSync(
      orderPath,
      JSON.stringify({
        _tag: "Order",
        decisions: [],
        project: "storefront",
        title: "Add health endpoint",
        doneWhen: "Health endpoint returns 200",
        subtraction: "Remove ad-hoc ping script.",
      }),
    );
    const ordered = await runTelar(
      binPath,
      ["answer", "c-000002", orderPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(ordered.status, ordered.stderr).toBe(0);
    expect(ordered.stdout).toContain("ANSWER_RECORDED c-000002");
    return { world, cosThread, logAfter1 };
  });
  it("spawns the chief of staff with no section and records OpenTopic then Order on a team with zero initialCases", async () => {
    await zeroInitial();
  });

  const zeroInitialOutcome = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosThread, logAfter1 } = await zeroInitial();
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
    const view2 = parseStatusView(status2);
    const archSeat = seatOf(view2, "architect");
    expect(view2.unseatedDebts).toEqual([]);

    const openCases = await runTelar(
      binPath,
      ["cases", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(openCases.status, openCases.stderr).toBe(0);
    const casesDoc: unknown = JSON.parse(openCases.stdout);
    const caseRows: unknown = isJsonRecord(casesDoc) ? casesDoc["rows"] : undefined;
    expect(Array.isArray(caseRows)).toBe(true);
    if (Array.isArray(caseRows)) {
      expect(caseRows).toContainEqual(
        expect.objectContaining({
          case: "c-000003",
          protocol: "outcome",
          state: "designing",
        }),
      );
    }

    const logAfter2 = readFileSync(world.logFile, "utf8");
    const pass2Log = logAfter2.slice(logAfter1.length);
    const spawnLines2 = pass2Log.split("\n").filter((l) => l.startsWith("SPAWN "));
    const archSpawn = spawnLines2.find((l) => l.includes(`env=acme/${archSeat} `));
    expect(archSpawn, pass2Log).toBeDefined();
    expect(archSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(archSpawn).not.toContain("--section");
    return { world, cosThread, archSeat, logAfter2 };
  });
  it("opens the ordered outcome in designing under an architect nested without --section under the chief of staff", async () => {
    await zeroInitialOutcome();
  });

  it("supports zero-initialCases daily workflow (OpenTopic -> Order -> outcome) and spawns no bb section", async () => {
    const binPath = inject("telarBin");
    const { world, cosThread, archSeat, logAfter2 } = await zeroInitialOutcome();
    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Add /healthz route returning 200 OK",
        removes: "Legacy ping script",
        plan: [{ title: "Add healthz handler", estLines: 15 }],
        estimatedLines: 15,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000003", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);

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
    const view3 = parseStatusView(status3);
    const leadSeat = seatOf(view3, "lead");
    expect(view3.unseatedDebts).toEqual([]);

    const logAfter3 = readFileSync(world.logFile, "utf8");
    const pass3Log = logAfter3.slice(logAfter2.length);
    const spawnLines3 = pass3Log.split("\n").filter((l) => l.startsWith("SPAWN "));
    const leadSpawn = spawnLines3.find((l) => l.includes(`env=acme/${leadSeat} `));
    expect(leadSpawn, pass3Log).toBeDefined();
    expect(leadSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(leadSpawn).not.toContain("--section");

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const multiAreaFirstPass = checkpoint(async () => {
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
    const makeOrigin = (name: string): string => {
      const dir = path.join(scratch, `multi-area-origin-${name}`);
      mkdirSync(dir, { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env: gitEnv });
      execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "initial"], {
        cwd: dir,
        env: gitEnv,
      });
      return dir;
    };
    const sfOrigin = makeOrigin("storefront");
    const opsOrigin = makeOrigin("ops");

    const world = openingWorld(scratch, "multi-area-sections", [], inject("checkedRoot"));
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
    printf 'PROJECT_CREATE args=%s\\n' "$*" >> "$LOG"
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
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-antigravity","title":"telar acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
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
        areas: [{ id: "web" }, { id: "infra" }],
        projects: [
          {
            id: "storefront",
            area: "web",
            kinds: ["service"],
            repos: [
              {
                id: "storefront",
                remote: sfOrigin,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "the checkout flow passes its tests",
            productionReady: false,
          },
          {
            id: "ops",
            area: "infra",
            kinds: ["service"],
            repos: [
              {
                id: "ops",
                remote: opsOrigin,
                defaultBranch: "main",
                idealPath: "ops",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "infra alerts pass their tests",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "Standalone storefront check",
            doneWhen: "Storefront smoke test passes",
            subtraction: "Remove ad-hoc smoke script.",
          },
        ],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            user: { manual: true },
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
    const view1 = parseStatusView(status1);
    expect(view1.unseatedDebts).toEqual([]);
    const cosSeat = seatOf(view1, "chief-of-staff");
    const archSfSeat = seatOf(view1, "architect");

    const logAfter1 = readFileSync(world.logFile, "utf8");
    const spawns1 = logAfter1.split("\n").filter((l) => l.startsWith("SPAWN "));
    const cosSpawn = spawns1.find((l) => l.includes(`env=acme/${cosSeat} `));
    expect(cosSpawn, logAfter1).toBeDefined();
    expect(cosSpawn).not.toContain("--section");
    expect(cosSpawn).not.toContain("--parent-thread");
    const cosThread = /id=(thread-\d+)/.exec(cosSpawn ?? "")?.[1];
    expect(cosThread).toBeDefined();

    const areaWebSpawn = spawns1.find((l) => l.includes("--title area · web "));
    expect(areaWebSpawn, logAfter1).toBeDefined();
    expect(areaWebSpawn).not.toContain("--section");
    expect(areaWebSpawn).not.toContain("--parent-thread");

    const areaInfraSpawn = spawns1.find((l) => l.includes("--title area · infra "));
    expect(areaInfraSpawn, logAfter1).toBeDefined();
    expect(areaInfraSpawn).not.toContain("--section");
    expect(areaInfraSpawn).not.toContain("--parent-thread");
    const areaInfraThread = /id=(thread-\d+)/.exec(areaInfraSpawn ?? "")?.[1];
    expect(areaInfraThread).toBeDefined();

    const archSfSpawn = spawns1.find((l) => l.includes(`env=acme/${archSfSeat} `));
    expect(archSfSpawn, logAfter1).toBeDefined();
    expect(archSfSpawn).toContain("--title architect · storefront ");
    expect(archSfSpawn).not.toContain("--section");
    expect(archSfSpawn).not.toContain("--parent-thread");
    return { world, cosSeat, archSfSeat, cosThread, areaInfraThread, logAfter1 };
  });
  it("spawns the multi-area chief of staff, area seats and standalone project architect top-level with no section", async () => {
    await multiAreaFirstPass();
  });

  it("spawns the multi-area standalone lead top-level and nests the area-descended architect under its area seat, with no section", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, archSfSeat, cosThread, areaInfraThread, logAfter1 } =
      await multiAreaFirstPass();
    const designPath = path.join(world.root, "design-sf.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Add storefront smoke check",
        removes: "Legacy smoke script",
        plan: [{ title: "Add smoke check", estLines: 10 }],
        estimatedLines: 10,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designedSf = await runTelar(
      binPath,
      ["answer", "c-000003", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSfSeat}` },
    );
    expect(designedSf.status, designedSf.stderr).toBe(0);

    const openTopicPath = path.join(world.root, "open-topic-infra.json");
    writeFileSync(
      openTopicPath,
      JSON.stringify({
        _tag: "OpenTopic",
        kind: "subject",
        title: "Add infra alert",
        doneWhen: "Infra alert triggers on failure",
        first: "Add an alert check for ops.",
      }),
    );
    const openedInfra = await runTelar(
      binPath,
      ["answer", "c-000002", openTopicPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(openedInfra.status, openedInfra.stderr).toBe(0);

    const orderOpsPath = path.join(world.root, "order-ops.json");
    writeFileSync(
      orderOpsPath,
      JSON.stringify({
        _tag: "Order",
        decisions: [],
        project: "ops",
        title: "Add infra alert",
        doneWhen: "Infra alert triggers on failure",
        subtraction: "Remove manual alert ping.",
      }),
    );
    const orderedOps = await runTelar(
      binPath,
      ["answer", "c-000004", orderOpsPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(orderedOps.status, orderedOps.stderr).toBe(0);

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
    const view2 = parseStatusView(status2);
    expect(view2.unseatedDebts).toEqual([]);
    const leadSfSeat = seatOf(view2, "lead");

    const logAfter2 = readFileSync(world.logFile, "utf8");
    const pass2Log = logAfter2.slice(logAfter1.length);
    const spawns2 = pass2Log.split("\n").filter((l) => l.startsWith("SPAWN "));

    const leadSfSpawn = spawns2.find((l) => l.includes(`env=acme/${leadSfSeat} `));
    expect(leadSfSpawn, pass2Log).toBeDefined();
    expect(leadSfSpawn).toContain("--title lead · storefront ");
    expect(leadSfSpawn).not.toContain("--section");
    expect(leadSfSpawn).not.toContain("--parent-thread");

    const archOpsSpawn = spawns2.find((l) => l.includes("--title architect · ops "));
    expect(archOpsSpawn, pass2Log).toBeDefined();
    expect(archOpsSpawn).not.toContain(`--parent-thread ${cosThread}`);
    expect(archOpsSpawn).toContain(`--parent-thread ${areaInfraThread}`);
    expect(archOpsSpawn).not.toContain("--section");

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const singleArea = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "single-area-clarity-origin");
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
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: originDir, env: gitEnv });
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "initial"], {
      cwd: originDir,
      env: gitEnv,
    });

    const world = openingWorld(scratch, "single-area-clarity", [], inject("checkedRoot"));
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
    printf 'PROJECT_CREATE args=%s\\n' "$*" >> "$LOG"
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
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-antigravity","title":"telar acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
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
        projects: [
          {
            id: "storefront",
            kinds: ["service"],
            repos: [
              {
                id: "storefront",
                remote: originDir,
                defaultBranch: "main",
                idealPath: "docs/ideal.md",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "Checkout tests pass in CI",
            productionReady: false,
          },
        ],
      }),
    );

    const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(checked.status, checked.stderr).toBe(0);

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
    const view1 = parseStatusView(status1);
    expect(view1.unseatedDebts).toEqual([]);
    expect(view1.seats.map((s) => s.role)).toEqual(["chief-of-staff", "user"]);
    const cosSeat = seatOf(view1, "chief-of-staff");

    const logAfter1 = readFileSync(world.logFile, "utf8");
    const spawns1 = logAfter1.split("\n").filter((l) => l.startsWith("SPAWN "));
    expect(spawns1).toHaveLength(1);
    const cosSpawn = spawns1[0];
    expect(cosSpawn, logAfter1).toContain(`env=acme/${cosSeat} `);
    expect(cosSpawn).not.toContain("--section");
    expect(cosSpawn).not.toContain("--parent-thread");
    const cosThread = /id=(thread-\d+)/.exec(cosSpawn ?? "")?.[1];
    expect(cosThread).toBeDefined();
    return { world, cosSeat, cosThread, logAfter1 };
  });
  it("seats only chief-of-staff and user on a single-area team without areas, project.area, or initialCases", async () => {
    await singleArea();
  });

  const singleAreaArch = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, cosThread, logAfter1 } = await singleArea();
    const openTopicPath = path.join(world.root, "open-topic.json");
    writeFileSync(
      openTopicPath,
      JSON.stringify({
        _tag: "OpenTopic",
        kind: "subject",
        title: "Add health endpoint",
        doneWhen: "Health endpoint returns 200",
        first: "Please add /healthz to storefront.",
      }),
    );
    const opened = await runTelar(
      binPath,
      ["answer", "c-000001", openTopicPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(opened.status, opened.stderr).toBe(0);

    const orderPath = path.join(world.root, "order.json");
    writeFileSync(
      orderPath,
      JSON.stringify({
        _tag: "Order",
        decisions: [],
        project: "storefront",
        title: "Add health endpoint",
        doneWhen: "Health endpoint returns 200",
        subtraction: "Remove ad-hoc ping script.",
      }),
    );
    const ordered = await runTelar(
      binPath,
      ["answer", "c-000002", orderPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(ordered.status, ordered.stderr).toBe(0);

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
    const view2 = parseStatusView(status2);
    const archSeat = seatOf(view2, "architect");
    expect(view2.unseatedDebts).toEqual([]);

    const openCases = await runTelar(
      binPath,
      ["cases", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(openCases.status, openCases.stderr).toBe(0);
    const casesDoc: unknown = JSON.parse(openCases.stdout);
    const caseRows: unknown = isJsonRecord(casesDoc) ? casesDoc["rows"] : undefined;
    expect(Array.isArray(caseRows)).toBe(true);
    if (Array.isArray(caseRows)) {
      expect(caseRows).toContainEqual(
        expect.objectContaining({
          case: "c-000003",
          protocol: "outcome",
          state: "designing",
        }),
      );
    }

    const logAfter2 = readFileSync(world.logFile, "utf8");
    const archSpawn = logAfter2
      .slice(logAfter1.length)
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${archSeat} `));
    expect(archSpawn, logAfter2).toBeDefined();
    expect(archSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(archSpawn).not.toContain("--section");
    return { archSeat, logAfter2 };
  });
  it("nests the single-area architect under chief-of-staff without a section", async () => {
    await singleAreaArch();
  });

  it("nests the single-area lead under chief-of-staff without a section", async () => {
    const binPath = inject("telarBin");
    const { world, cosThread } = await singleArea();
    const { archSeat, logAfter2 } = await singleAreaArch();
    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Add /healthz route",
        removes: "Legacy ping script",
        plan: [{ title: "Add handler", estLines: 12 }],
        estimatedLines: 12,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000003", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);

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
    const view3 = parseStatusView(status3);
    const leadSeat = seatOf(view3, "lead");
    expect(view3.unseatedDebts).toEqual([]);

    const logAfter3 = readFileSync(world.logFile, "utf8");
    const leadSpawn = logAfter3
      .slice(logAfter2.length)
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${leadSeat} `));
    expect(leadSpawn, logAfter3).toBeDefined();
    expect(leadSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(leadSpawn).not.toContain("--section");

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  it("refuses multi-area config omitting project.area at admission", () => {
    const refused = call({
      type: "call",
      id: "ma-missing-area",
      point: "install:admit",
      args: {
        config: {
          name: "acme",
          areas: [{ id: "web" }, { id: "infra" }],
          projects: [
            {
              id: "storefront",
              kinds: ["service"],
              repos: [
                {
                  id: "storefront",
                  remote: "https://example.com/acme/storefront.git",
                  defaultBranch: "main",
                  idealPath: "docs/ideal.md",
                  ci: { _tag: "NotApplicable", reason: "test" },
                },
              ],
              doneWhen: "Tests pass",
              productionReady: false,
            },
          ],
        },
      },
    });
    expect(refused).toMatchObject({
      type: "answer",
      id: "ma-missing-area",
      value: [
        expect.objectContaining({
          path: "projects[0].area",
        }),
      ],
    });
  });
});
