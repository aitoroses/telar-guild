import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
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

const scratch = createHostScratch("host-d4-cache-and-health-");

describe("guild host: D4 workspaceCacheFiles and health.no-regression roots", () => {
  const d4CacheMaterialized = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "d4-cache-origin");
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
    writeFileSync(path.join(originDir, "README.md"), "# D4 cache repo\n", "utf8");
    git(originDir, "add", "README.md");
    git(originDir, "commit", "-q", "-m", "initial");

    const world = openingWorld(scratch, "d4-workspace-cache", [], inject("checkedRoot"));
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

export default guild.config({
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
          remote: ${JSON.stringify(originDir)},
          defaultBranch: "main",
          idealPath: "README.md",
          ci: { _tag: "NotApplicable", reason: "local test repo" },
          workspaceCacheFiles: [
            {
              path: ".tool-cache.toml",
              content: '[cache]\\ndir = "{{cache}}/tool"\\n',
            },
          ],
        },
      ],
      doneWhen: "Workspace cache files are materialized outside the git worktree",
      productionReady: false,
    },
  ],
  initialCases: [
    {
      project: "storefront",
      title: "Verify declarative workspace cache",
      doneWhen: "Cache files live in roots/workspaces and worktree stays clean",
      subtraction: "Remove manual host cache setup.",
    },
  ],
  seating: {
    runner: "guild/runner/bb/1",
    roles: {
      area: { manual: true },
      user: { manual: true },
    },
  },
});
`,
      "utf8",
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
    const archSeat = seatOf(view1, "architect");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const workspacesRoot = path.join(stateRoots, "workspaces");
    const archWorktree = path.join(workspacesRoot, archSeat, "storefront");
    const cacheConfigPath = path.join(workspacesRoot, ".tool-cache.toml");
    const expectedCacheDir = path.join(stateRoots, "cache", "storefront", "tool");

    expect(existsSync(archWorktree)).toBe(true);
    expect(git(archWorktree, "status", "--porcelain")).toBe("");
    // .tool-cache.toml sits directly in the ancestor workspaces root above <seat>/<repo>
    expect(path.relative(workspacesRoot, archWorktree)).toBe(path.join(archSeat, "storefront"));
    const renderedToml = readFileSync(cacheConfigPath, "utf8");
    expect(renderedToml).toBe(`[cache]\ndir = "${expectedCacheDir}"\n`);
    const parsedToml: unknown = JSON.parse(
      execFileSync(
        "python3",
        [
          "-I",
          "-c",
          "import json, sys, tomllib; print(json.dumps(tomllib.load(sys.stdin.buffer)))",
        ],
        { input: renderedToml, encoding: "utf8" },
      ),
    );
    expect(parsedToml).toEqual({ cache: { dir: expectedCacheDir } });
    return { world, archWorktree, cacheConfigPath };
  });
  it("D4: materializes workspaceCacheFiles as valid TOML above the clean git worktree", async () => {
    await d4CacheMaterialized();
  });

  it("D4: keeps the workspaceCacheFiles file when its seat's thread is lost", async () => {
    const binPath = inject("telarBin");
    const { world, archWorktree, cacheConfigPath } = await d4CacheMaterialized();
    // Lose the seat's thread: the worktree and its workspace cache file both survive
    writeFileSync(
      path.join(world.binDir, "bb"),
      readFileSync(path.join(world.binDir, "bb"), "utf8").replace(
        '"archivedAt":null',
        '"archivedAt":1796042075000',
      ),
    );
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    expect(existsSync(archWorktree)).toBe(true);
    expect(existsSync(cacheConfigPath)).toBe(true);
  });

  const d4 = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "d4-measure-origin");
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
    writeFileSync(path.join(originDir, "README.md"), "# D4 measure repo\n", "utf8");
    git(originDir, "add", "README.md");
    git(originDir, "commit", "-q", "-m", "initial");
    const headSha = git(originDir, "rev-parse", "HEAD");

    const world = openingWorld(scratch, "d4-measure-roots", [], inject("checkedRoot"));
    const stdinCapture = path.join(world.root, "measure-stdin.json");
    const measureScript = path.join(world.binDir, "measure-health.sh");
    writeFileSync(
      measureScript,
      `#!/bin/sh
set -eu
cat > ${JSON.stringify(stdinCapture)}
printf '{"ok":true,"evidence":{"readings":{"lint-warnings":0}}}\\n'
`,
      "utf8",
    );
    chmodSync(measureScript, 0o755);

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
                idealPath: "README.md",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
                measureCommand: [measureScript],
              },
            ],
            doneWhen: "Health measure command observes roots.repos",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "Verify measureCommand repos root",
            doneWhen: "health.no-regression receives roots.repos on stdin",
            subtraction: "Remove ad-hoc checkout inside measure scripts.",
          },
        ],
        seating: {
          roles: {
            area: { manual: true },
            "chief-of-staff": { manual: true },
            user: { manual: true },
            lead: { manual: true },
            architect: { manual: true },
            builder: { manual: true },
            reviewer: { manual: true },
          },
        },
      }),
      "utf8",
    );

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(res.status, res.stderr).toBe(0);
    };
    const statusJson = async () => {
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
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      return runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
    };
    const showSeat = async (seat: string) => {
      const res = await runTelar(binPath, ["show", "--json", "--full"], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, res.stderr).toBe(0);
      const parsed: unknown = JSON.parse(res.stdout);
      if (!isJsonRecord(parsed)) throw new Error(`not a seat view: ${res.stdout}`);
      const rawCases = Array.isArray(parsed["cases"]) ? parsed["cases"] : [];
      return rawCases.filter(isJsonRecord).map((c) => ({
        id: String(c["case"]),
        protocol: String(c["protocol"]),
        state: String(c["state"]),
      }));
    };

    // Drive outcome c-000002 through designing -> shaped -> building -> reading -> merging -> released -> seen
    await hostOnce();
    const st1 = await statusJson();
    const archSeat = seatOf(st1, "architect");
    expect(
      (
        await answerJson("c-000002", archSeat, "design", {
          _tag: "Design",
          decisions: [],
          summary: "Wire repos root to measureCommand",
          removes: "Extra checkout in measure script",
          plan: [{ title: "Run measure against bare mirror", estLines: 15 }],
          estimatedLines: 15,
          sizeReference: HOST_SIZE_REFERENCE,
          changeKind: "same-shape",
          invariants: ["Existing behavior outside the change stays the same"],
          outOfScope: [],
        })
      ).status,
    ).toBe(0);

    await hostOnce();
    const st2 = await statusJson();
    const leadSeat = seatOf(st2, "lead");
    expect(
      (await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] })).status,
    ).toBe(0);
    return {
      world,
      headSha,
      stdinCapture,
      leadSeat,
      hostOnce,
      statusJson,
      answerJson,
      showSeat,
    };
  });
  it("D4: drives a measured outcome to Go", async () => {
    await d4();
  });

  it("D4: builds and reads the measured outcome as Ready", async () => {
    const { headSha, leadSeat, hostOnce, statusJson, answerJson, showSeat } = await d4();
    await hostOnce();
    const st3 = await statusJson();
    const builderSeat = seatOf(st3, "builder");
    expect(
      (
        await answerJson("c-000002", builderSeat, "built", {
          _tag: "Built",
          decisions: [],
          repo: "storefront",
          head: headSha,
          prodChangedLines: 15,
          totalChangedLines: 15,
          realStartCheck: { command: "just check", result: "passed" },
          removedLines: 5,
        })
      ).status,
    ).toBe(0);

    await hostOnce();
    const leadCases = await showSeat(leadSeat);
    const readingCaseId = leadCases.find((c) => c.protocol === "reading")?.id ?? "";
    expect(readingCaseId).not.toBe("");
    const st4 = await statusJson();
    const reviewerSeat = seatOf(st4, "reviewer");
    expect(
      (
        await answerJson(readingCaseId, reviewerSeat, "ready", {
          _tag: "Ready",
          findings: [],
          testFindings: [],
          priorResolutions: [],
        })
      ).status,
    ).toBe(0);
  });

  it("D4: passes roots.repos on stdin to measureCommand during health.no-regression", async () => {
    const { world, headSha, stdinCapture, leadSeat, hostOnce, answerJson } = await d4();
    expect(
      (await answerJson("c-000002", leadSeat, "accept", { _tag: "Accept", decisions: [] })).status,
    ).toBe(0);
    expect(
      (await answerJson("c-000002", leadSeat, "merge", { _tag: "Merge", decisions: [] })).status,
    ).toBe(0);
    expect(
      (
        await answerJson("c-000002", leadSeat, "end-at-released", {
          _tag: "EndAtReleased",
          decisions: [],
          reason: "Local non-production repo",
        })
      ).status,
    ).toBe(0);

    // Host pass observes health.no-regression via commandObserver and forwards roots.repos on stdin
    await hostOnce();
    expect(existsSync(stdinCapture)).toBe(true);
    const captured: unknown = JSON.parse(readFileSync(stdinCapture, "utf8"));
    const expectedReposRoot = path.join(
      world.home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "repos",
    );
    expect(captured).toMatchObject({
      check: "health.no-regression",
      args: { repo: "storefront", head: headSha },
      roots: { repos: expectedReposRoot },
    });

    // Close succeeds cleanly once health.no-regression passed
    const closed = await answerJson("c-000002", leadSeat, "close", {
      _tag: "Close",
      prune: "Measured without regression",
    });
    expect(closed.status, closed.stderr).toBe(0);
  });
});
