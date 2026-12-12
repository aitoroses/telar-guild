import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, inject, it } from "vitest";
import { call, guild } from "../installation/installation.mjs";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  KICKOFF,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-routing-and-hotswitch-");

describe("guild host: routing adoption and D2 provider hot-switch", () => {
  const liveRouting = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "host-d2-routing-replay", [], inject("checkedRoot"));
    const seating = {
      roles: {
        area: { manual: true },
        "chief-of-staff": { manual: true },
        architect: { manual: true },
        lead: { manual: true },
        builder: { manual: true },
        user: { manual: true },
      },
    };
    const baseProjects = [
      {
        id: "storefront",
        area: "web",
        kinds: ["service"],
        repos: [
          {
            id: "storefront",
            remote: "https://github.com/acme/storefront.git",
            defaultBranch: "main",
            idealPath: "docs/ideal.md",
          },
        ],
        doneWhen: "Checkout tests pass",
        productionReady: false,
      },
    ];

    // 1. Verify guild.config + install:admit (in-memory and across JSON round-trip) and telar check
    // refuse non-enumerable and enumerable forbidden own keys in providerOptions and allowedAreas violations.
    for (const badKey of ["__proto__", "constructor"] as const) {
      const hiddenOpts: Record<string, string> = {};
      Object.defineProperty(hiddenOpts, badKey, { value: "x" });
      const badHostCfg = guild.config({
        name: "acme",
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            cap: 0.8,
            providerOptions: hiddenOpts,
          },
        ],
      });
      expect(
        badHostCfg.spec,
        `guild.config must omit spec for non-enumerable ${badKey}`,
      ).toBeUndefined();
      const roundTripped: unknown = JSON.parse(JSON.stringify(badHostCfg));
      const wireVariants: readonly (readonly [string, unknown])[] = [
        ["in-memory", badHostCfg],
        ["json-roundtrip", roundTripped],
      ];
      for (const [mode, wireCfg] of wireVariants) {
        const admitReply = call({
          type: "call",
          id: `hidden-${badKey}-${mode}`,
          point: "install:admit",
          args: { config: wireCfg },
        });
        expect(admitReply, `${badKey} (${mode})`).toMatchObject({
          type: "answer",
          value: [
            expect.objectContaining({
              path: "accounts[0].providerOptions",
              message: `providerOptions key "${badKey}" is forbidden`,
            }),
          ],
        });
      }
    }

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";
const hiddenProto: Record<string, string> = {};
Object.defineProperty(hiddenProto, "__proto__", { value: "x" });
export default guild.config({
  name: "acme",
  areas: [{ id: "web" }, { id: "infra" }],
  accounts: [
    {
      id: "infra-only",
      provider: "acp-claude-a",
      cap: 0.8,
      allowedAreas: ["infra"],
      providerOptions: hiddenProto,
    },
  ],
  projects: ${JSON.stringify(baseProjects)},
  routing: [
    { match: { project: "storefront" }, prefer: { account: "infra-only" } },
  ],
  seating: ${JSON.stringify(seating)},
});
`,
    );
    const badProtoCheck = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(badProtoCheck.status).not.toBe(0);
    expect(badProtoCheck.stdout).toContain("accounts[0].providerOptions");

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "infra-only",
            provider: "acp-claude-a",
            cap: 0.8,
            allowedAreas: ["infra"],
          },
        ],
        projects: baseProjects,
        routing: [{ match: { project: "storefront" }, prefer: { account: "infra-only" } }],
        seating,
      }),
    );
    const badAreaCheck = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(badAreaCheck.status).not.toBe(0);
    expect(badAreaCheck.stdout).toContain("routing[0].prefer.account");

    // 2. Write valid initial config with accounts[] (including providerOptions) and routing[].
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            defaultModel: "claude-opus-4-6",
            defaultEffort: "high",
            providerOptions: { mode: "bypassPermissions" },
            cap: 0.8,
            allowedAreas: ["web", "infra"],
            enabled: true,
          },
          {
            id: "backup",
            provider: "acp-claude-b",
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "medium",
            cap: 0.6,
          },
        ],
        projects: baseProjects,
        routing: [
          {
            match: {},
            prefer: { account: "primary" },
            fallback: [{ account: "backup" }],
          },
          {
            match: { project: "storefront", role: "architect" },
            prefer: { account: "primary", model: "claude-opus-4-6", effort: "xhigh" },
          },
        ],
        seating,
      }),
    );

    const check1 = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(check1.status, check1.stderr).toBe(0);
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    return { world, seating, baseProjects };
  });
  it("refuses forbidden providerOptions keys and an area-violating route, then hosts a valid accounts[] and routing[] config", async () => {
    await liveRouting();
  }, 30_000);

  it("adopts live accounts[] and routing[] updates via rules-adopted, preserves providerOptions, and passes telar replay", async () => {
    const binPath = inject("telarBin");
    const { world, seating, baseProjects } = await liveRouting();
    // 3. Edit telar.config.ts live to change routing and account providerOptions/effort/enabled.
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            defaultModel: "claude-opus-4-6",
            defaultEffort: "max",
            providerOptions: { mode: "bypassPermissions", profile: "live" },
            cap: 0.8,
            allowedAreas: ["web", "infra"],
            enabled: false,
          },
          {
            id: "backup",
            provider: "acp-claude-b",
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "high",
            providerOptions: { mode: "bypassPermissions" },
            cap: 0.6,
            enabled: true,
          },
        ],
        projects: baseProjects,
        routing: [
          {
            match: {},
            prefer: { account: "backup", effort: "high" },
          },
          {
            match: { project: "storefront", role: "architect" },
            prefer: { account: "backup", model: "claude-sonnet-4-6", effort: "xhigh" },
            fallback: [{ account: "primary" }],
          },
        ],
        seating,
      }),
    );

    const check2 = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(check2.status, check2.stderr).toBe(0);
    expect(check2.stdout).toMatch(/^rules [0-9a-f]+ -> [0-9a-f]+$/m);
    expect(check2.stdout).not.toMatch(/^cases [0-9a-f]+ -> [0-9a-f]+$/m);

    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    // 4. Verify rules-adopted recorded the updated accounts (including providerOptions) and routing.
    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const rulesRows = db
      .prepare(
        "SELECT json_extract(payload, '$.rules') AS hash FROM facts WHERE kind = 'rules-adopted' ORDER BY seq ASC",
      )
      .all();
    expect(rulesRows.length).toBeGreaterThanOrEqual(2);
    const firstHash = rulesRows[0]?.["hash"];
    const latestHash = rulesRows.at(-1)?.["hash"];
    expect(typeof firstHash).toBe("string");
    expect(typeof latestHash).toBe("string");
    expect(latestHash).not.toBe(firstHash);
    const latestArtifact = db
      .prepare("SELECT canonical_json FROM rules_artifacts WHERE rules_hash = ?")
      .get(String(latestHash));
    db.close();
    expect(typeof latestArtifact?.["canonical_json"]).toBe("string");
    const parsedLatest: unknown = JSON.parse(String(latestArtifact?.["canonical_json"]));
    expect(parsedLatest).toMatchObject({
      accounts: [
        {
          id: "primary",
          provider: "acp-claude-a",
          cap: 0.8,
          enabled: false,
          defaultModel: "claude-opus-4-6",
          defaultEffort: "max",
          providerOptions: { mode: "bypassPermissions", profile: "live" },
          allowedAreas: ["web", "infra"],
        },
        {
          id: "backup",
          provider: "acp-claude-b",
          cap: 0.6,
          enabled: true,
          defaultModel: "claude-sonnet-4-6",
          defaultEffort: "high",
          providerOptions: { mode: "bypassPermissions" },
        },
      ],
      routing: [
        {
          match: {},
          prefer: { account: "backup", effort: "high" },
        },
        {
          match: { project: "storefront", role: "architect" },
          prefer: { account: "backup", model: "claude-sonnet-4-6", effort: "xhigh" },
          fallback: [{ account: "primary" }],
        },
      ],
    });

    // 5. Replay trail and assert REPLAY_OK.
    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 30_000);

  it("D2 Tests 1-3: hot-switches architect provider in-worktree with output handoff & child reparenting, updates model/effort in-place, and routes blind reviewer via rules reload", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "host-d2-tests-1-to-3", [], inject("checkedRoot"));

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
    const outputFile = path.join(world.root, "bb-output.txt");
    const threadProvidersFile = path.join(world.root, "bb-providers.tsv");
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(updatedAtFile, "1796300000000", "utf8");
    writeFileSync(outputFile, "Architect design decision line.\n".repeat(120), "utf8");
    writeFileSync(threadProvidersFile, "", "utf8");

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
OUT_FILE=${JSON.stringify(outputFile)}
PROV_FILE=${JSON.stringify(threadProvidersFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "provider list")
    printf 'PROVIDER_LIST\\n' >> "$LOG"
    printf '[{"id":"acp-claude-1","available":true},{"id":"acp-claude-2","available":true}]\\n'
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
    prompt="$(cat)"
    printf 'SPAWN id=%s args=%s\\n' "$id" "$*" >> "$LOG"
    printf '%s\\n' "$prompt" | sed 's/^/  /' >> "$LOG"
    printf '{"id":"%s"}\\n' "$id"
    ;;
  "thread update")
    printf 'UPDATE id=%s args=%s\\n' "$3" "$*" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread tell")
    msg="$(cat)"
    printf 'TELL id=%s\\n' "$3" >> "$LOG"
    printf '%s\\n' "$msg" | sed 's/^/  /' >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread output")
    printf 'OUTPUT id=%s\\n' "$3" >> "$LOG"
    cat "$OUT_FILE"
    ;;
  "thread list")
    printf 'LIST args=%s\\n' "$*" >> "$LOG"
    printf '[{"id":"child-live-1","parentThreadId":"thread-1","status":"active","archivedAt":null}]\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    prov="$(awk -F'\\t' -v id="$3" '$1==id {p=$2} END {print (p ? p : "acp-claude-1")}' "$PROV_FILE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"%s","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796300000000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$prov" "$st" "$upd" "$st"
    ;;
  "thread log")
    printf '[]\\n'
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

    const writeTeamConfig = (
      archPrefer: { account: string; model: string; effort: string },
      revPrefer: { account: string; model: string; effort: string },
    ) => {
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
              defaultModel: "opus",
              defaultEffort: "high",
              providerOptions: { mode: "bypassPermissions" },
              cap: 0.8,
              enabled: true,
            },
            {
              id: "claude-2",
              provider: "acp-claude-2",
              defaultModel: "opus",
              defaultEffort: "high",
              providerOptions: { mode: "bypassPermissions" },
              cap: 0.8,
              enabled: true,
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
          initialCases: [KICKOFF],
          routing: [
            { match: {}, prefer: { account: "claude-1" }, fallback: [{ account: "claude-2" }] },
            {
              match: { project: "storefront", role: "architect" },
              prefer: archPrefer,
              fallback: [{ account: archPrefer.account === "claude-1" ? "claude-2" : "claude-1" }],
            },
            { match: { role: "reviewer" }, prefer: revPrefer },
          ],
          seating: {
            runner: "guild/runner/bb/1",
            roles: {
              area: { manual: true },
              "chief-of-staff": { manual: true },
              lead: { manual: true },
              builder: { manual: true },
              user: { manual: true },
              architect: { runner: "guild/runner/bb/1" },
              reviewer: { runner: "guild/runner/bb/1" },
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

    // Initial config: architect on claude-1 (opus, high), reviewer on claude-1.
    writeTeamConfig(
      { account: "claude-1", model: "opus", effort: "high" },
      { account: "claude-1", model: "opus", effort: "high" },
    );
    await hostOnce();
    const cosSeat = seatOf(await statusView(), "chief-of-staff");

    // Order #1 wakes architect on thread-1 (acp-claude-1) and creates its worktree.
    const ord1 = await answerJson("c-000002", cosSeat, "order-1", {
      _tag: "Order",
      decisions: [],
      project: "storefront",
      title: "Outcome 1",
      doneWhen: "Outcome 1 done",
      subtraction: "Remove old path",
    });
    expect(ord1.status, ord1.stderr).toBe(0);
    await hostOnce();
    const archSeat = seatOf(await statusView(), "architect");
    const archWorktree = path.join(
      world.home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "workspaces",
      archSeat,
      "storefront",
    );
    expect(existsSync(archWorktree)).toBe(true);
    writeFileSync(path.join(archWorktree, "arch-dirty.md"), "keep-across-hot-switch\n", "utf8");

    // Architect finishes Design on Outcome 1 (c-000003) and thread-1 goes idle.
    const des1 = await answerJson("c-000003", archSeat, "design-1", {
      _tag: "Design",
      decisions: [],
      summary: "Design 1",
      removes: "Old code",
      plan: [{ title: "Step 1", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    expect(des1.status, des1.stderr).toBe(0);
    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796300010000", "utf8");
    await hostOnce();

    // TEST 1: Hot account/provider switch via telar.config.ts reload (claude-1 -> claude-2).
    writeTeamConfig(
      { account: "claude-2", model: "opus", effort: "high" },
      { account: "claude-1", model: "opus", effort: "high" },
    );
    const ord2 = await answerJson("c-000002", cosSeat, "order-2", {
      _tag: "Order",
      decisions: [],
      project: "storefront",
      title: "Outcome 2",
      doneWhen: "Outcome 2 done",
      subtraction: "Remove old path 2",
    });
    expect(ord2.status, ord2.stderr).toBe(0);

    const logBeforeSwitch = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const switchSlice = readFileSync(world.logFile, "utf8").slice(logBeforeSwitch.length);
    expect(switchSlice).not.toContain("TELL id=thread-1");
    expect(switchSlice).toContain("OUTPUT id=thread-1");
    expect(switchSlice).toContain("SPAWN id=thread-2");
    expect(switchSlice).toContain("--provider acp-claude-2");
    expect(switchSlice).toContain(`--environment ${archWorktree}`);
    expect(switchSlice).toContain("Last reply from the previous thread:");
    expect(switchSlice).toContain("Architect design decision line.");
    expect(switchSlice).toContain(
      "UPDATE id=child-live-1 args=thread update child-live-1 --parent-thread thread-2 --json",
    );
    expect(switchSlice).toContain("STOP id=thread-1");
    expect(switchSlice).toContain("ARCHIVE id=thread-1");
    expect(switchSlice.indexOf("UPDATE id=child-live-1")).toBeLessThan(
      switchSlice.indexOf("ARCHIVE id=thread-1"),
    );
    expect(readFileSync(path.join(archWorktree, "arch-dirty.md"), "utf8")).toBe(
      "keep-across-hot-switch\n",
    );

    // Architect finishes Design on Outcome 2 (c-000004) and thread-2 goes idle.
    const des2 = await answerJson("c-000004", archSeat, "design-2", {
      _tag: "Design",
      decisions: [],
      summary: "Design 2",
      removes: "Old code 2",
      plan: [{ title: "Step 2", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    expect(des2.status, des2.stderr).toBe(0);
    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796300020000", "utf8");
    await hostOnce();

    // TEST 2: In-place model/effort change on same account (claude-2: opus/high -> sonnet/medium).
    writeTeamConfig(
      { account: "claude-2", model: "sonnet", effort: "medium" },
      { account: "claude-2", model: "sonnet", effort: "high" },
    );
    const ord3 = await answerJson("c-000002", cosSeat, "order-3", {
      _tag: "Order",
      decisions: [],
      project: "storefront",
      title: "Outcome 3",
      doneWhen: "Outcome 3 done",
      subtraction: "Remove old path 3",
    });
    expect(ord3.status, ord3.stderr).toBe(0);

    const logBeforeInPlace = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const inPlaceSlice = readFileSync(world.logFile, "utf8").slice(logBeforeInPlace.length);
    expect(inPlaceSlice).toContain(
      "UPDATE id=thread-2 args=thread update thread-2 --model sonnet --reasoning-level medium --json",
    );
    expect(inPlaceSlice).toContain("TELL id=thread-2");
    expect(inPlaceSlice).not.toContain("SPAWN");
    expect(inPlaceSlice).not.toContain("STOP");
    expect(inPlaceSlice).not.toContain("ARCHIVE");

    // TEST 3: Blind reviewer resolves updated route (claude-2) from unfiltered powers.read.rules().
    const leadSeat = seatOf(await statusView(), "lead");
    const went = await answerJson("c-000003", leadSeat, "go-1", { _tag: "Go", decisions: [] });
    expect(went.status, went.stderr).toBe(0);
    await hostOnce();
    const builderSeat = seatOf(await statusView(), "builder");
    const built = await answerJson("c-000003", builderSeat, "built-1", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: git(originDir, "rev-parse", "HEAD"),
      prodChangedLines: 10,
      totalChangedLines: 10,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 2,
    });
    expect(built.status, built.stderr).toBe(0);

    const logBeforeReviewer = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const revSlice = readFileSync(world.logFile, "utf8").slice(logBeforeReviewer.length);
    expect(revSlice).toContain("SPAWN id=thread-3");
    expect(revSlice).toContain("--provider acp-claude-2");
    expect(revSlice).toContain("--model sonnet");
    expect(revSlice).toContain("--reasoning-level high");

    // Confirm blind reviewer view is completely intact (sees only its reading and parent outcome, never conversation or sibling outcomes).
    const revSeat = seatOf(await statusView(), "reviewer");
    const revShow = await runTelar(
      binPath,
      ["show", "--json", "--full"],
      world.config,
      world.home,
      {
        ...world.env,
        TELAR_SEAT: `acme/${revSeat}`,
      },
    );
    expect(revShow.status, revShow.stderr).toBe(0);
    const revShowParsed: unknown = JSON.parse(revShow.stdout);
    const revCases =
      isJsonRecord(revShowParsed) && Array.isArray(revShowParsed["cases"])
        ? revShowParsed["cases"]
            .filter((c): c is Readonly<Record<string, unknown>> => isJsonRecord(c))
            .map((c) => String(c["case"]))
        : [];
    expect(isJsonRecord(revShowParsed) ? revShowParsed["format"] : undefined).toBe("telar.show/2");
    expect(revCases).toEqual(["c-000003", "c-000006"]);
    expect(revShow.stdout).not.toContain("c-000004");
    expect(revShow.stdout).not.toContain("c-000005");

    // Verify SeatBound preserved same architect seat_id and trail replays cleanly.
    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const archBounds = db
      .prepare(
        "SELECT json_extract(payload, '$.holder.thread') AS thread, json_extract(payload, '$.holder.account') AS account, json_extract(payload, '$.holder.model') AS model, json_extract(payload, '$.holder.effort') AS effort FROM facts WHERE kind = 'seat-bound' AND json_extract(payload, '$.seat_id') = ? ORDER BY seq ASC",
      )
      .all(archSeat);
    db.close();
    expect(archBounds.at(-1)).toEqual({
      thread: "thread-2",
      account: "claude-2",
      model: "sonnet",
      effort: "medium",
    });

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 45_000);
});
