import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { call } from "../installation/installation.mjs";
import { acpEvents, acpSessionSeats, readLog } from "./lib/fake-acp.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  acpSeating,
  checkpoint,
  createHostScratch,
  initOrigin,
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

// Exercise the session cwd assertions through a temp directory alias even on a physical volume.
const parent = createHostScratch("host-areas-");
const alias = path.join(parent, "alias");
mkdirSync(path.join(parent, "real"));
symlinkSync("real", alias, "dir");
const scratch = createHostScratch("run-", alias);

const stateRootsOf = (home: string): string =>
  path.join(home, ".local", "state", "telar", "acme", "roots");

describe("guild host: zero-initial, multi-area, and single-area topologies", () => {
  const zeroInitial = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "zero-initial-cases", [], inject("checkedRoot"), {
      area: { manual: true },
      user: { manual: true },
    });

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

    const logAfter1 = readLog(world.acp.log);
    expect(acpEvents(logAfter1)).toContainEqual(
      expect.objectContaining({
        event: "session/new",
        seat: `acme/${cosSeat}`,
        cwd: path.join(stateRootsOf(world.home), "home"),
      }),
    );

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
    return { world, logAfter1 };
  });
  it("starts the chief of staff's session and records OpenTopic then Order on a team with zero initialCases", async () => {
    await zeroInitial();
  });

  const zeroInitialOutcome = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, logAfter1 } = await zeroInitial();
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

    const logAfter2 = readLog(world.acp.log);
    expect(acpEvents(logAfter2.slice(logAfter1.length))).toContainEqual(
      expect.objectContaining({
        event: "session/new",
        seat: `acme/${archSeat}`,
        cwd: path.join(stateRootsOf(world.home), "workspaces", archSeat, "storefront"),
      }),
    );
    return { world, archSeat, logAfter2 };
  });
  it("opens the ordered outcome in designing and starts its architect's session in the project worktree", async () => {
    await zeroInitialOutcome();
  });

  it("supports zero-initialCases daily workflow (OpenTopic -> Order -> outcome) and starts the lead's session", async () => {
    const binPath = inject("telarBin");
    const { world, archSeat, logAfter2 } = await zeroInitialOutcome();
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

    const pass3Log = readLog(world.acp.log).slice(logAfter2.length);
    expect(acpSessionSeats(pass3Log), pass3Log).toContain(`acme/${leadSeat}`);

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const multiAreaFirstPass = checkpoint(async () => {
    const binPath = inject("telarBin");
    const sfOrigin = initOrigin(path.join(scratch, "multi-area-origin-storefront"));
    const opsOrigin = initOrigin(path.join(scratch, "multi-area-origin-ops"));

    const world = openingWorld(scratch, "multi-area-sections", [], inject("checkedRoot"));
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
        seating: acpSeating(world.acp, { user: { manual: true } }),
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

    const stateRoots = stateRootsOf(world.home);
    const homeRoot = path.join(stateRoots, "home");
    const areaSeatOf = new Map<string, string>();
    for (const { seat } of view1.seats.filter((s) => s.role === "area")) {
      const shown = await runTelar(
        binPath,
        ["show", "--json", "--full"],
        world.config,
        world.home,
        {
          ...world.env,
          TELAR_SEAT: `acme/${seat}`,
        },
      );
      expect(shown.status, shown.stderr).toBe(0);
      const doc: unknown = JSON.parse(shown.stdout);
      const cases: unknown = isJsonRecord(doc) ? doc["cases"] : undefined;
      const first: unknown = Array.isArray(cases) ? cases[0] : undefined;
      if (isJsonRecord(first) && typeof first["title"] === "string") {
        areaSeatOf.set(first["title"], seat);
      }
    }
    expect([...areaSeatOf.keys()].toSorted()).toEqual(["Area infra", "Area web"]);

    const logAfter1 = readLog(world.acp.log);
    const sessions1 = acpEvents(logAfter1).filter((e) => e.event === "session/new");
    for (const seat of [cosSeat, areaSeatOf.get("Area web"), areaSeatOf.get("Area infra")]) {
      expect(sessions1, logAfter1).toContainEqual(
        expect.objectContaining({ seat: `acme/${seat}`, cwd: homeRoot }),
      );
    }
    expect(sessions1, logAfter1).toContainEqual(
      expect.objectContaining({
        seat: `acme/${archSfSeat}`,
        cwd: path.join(stateRoots, "workspaces", archSfSeat, "storefront"),
      }),
    );
    return { world, cosSeat, archSfSeat, logAfter1 };
  });
  it("starts the multi-area chief of staff's, each area seat's and the standalone project architect's sessions", async () => {
    await multiAreaFirstPass();
  });

  it("starts the multi-area standalone lead's session and the area-descended architect's session in its project worktree", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, archSfSeat, logAfter1 } = await multiAreaFirstPass();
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

    const archOpsSeat = view2.seats.find(
      (s) => s.role === "architect" && s.seat !== archSfSeat,
    )?.seat;
    expect(archOpsSeat, JSON.stringify(view2.seats)).toBeDefined();

    const stateRoots = stateRootsOf(world.home);
    const pass2Log = readLog(world.acp.log).slice(logAfter1.length);
    const sessions2 = acpEvents(pass2Log).filter((e) => e.event === "session/new");
    expect(sessions2, pass2Log).toContainEqual(
      expect.objectContaining({
        seat: `acme/${leadSfSeat}`,
        cwd: path.join(stateRoots, "workspaces", leadSfSeat, "storefront"),
      }),
    );
    expect(sessions2, pass2Log).toContainEqual(
      expect.objectContaining({
        seat: `acme/${archOpsSeat}`,
        cwd: path.join(stateRoots, "workspaces", archOpsSeat ?? "", "ops"),
      }),
    );

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const singleArea = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "single-area-clarity", [], inject("checkedRoot"));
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
                remote: world.origin,
                defaultBranch: "main",
                idealPath: "docs/ideal.md",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "Checkout tests pass in CI",
            productionReady: false,
          },
        ],
        seating: acpSeating(world.acp),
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
    expect(view1.seats.map((s) => s.role)).toEqual(["chief-of-staff"]);
    const cosSeat = seatOf(view1, "chief-of-staff");

    const logAfter1 = readLog(world.acp.log);
    expect(acpSessionSeats(logAfter1), logAfter1).toEqual([`acme/${cosSeat}`]);
    return { world, cosSeat, logAfter1 };
  });
  it("seats only chief-of-staff and user on a single-area team without areas, project.area, or initialCases", async () => {
    await singleArea();
  });

  const singleAreaArch = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, logAfter1 } = await singleArea();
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

    const logAfter2 = readLog(world.acp.log);
    expect(acpEvents(logAfter2.slice(logAfter1.length))).toContainEqual(
      expect.objectContaining({
        event: "session/new",
        seat: `acme/${archSeat}`,
        cwd: path.join(stateRootsOf(world.home), "workspaces", archSeat, "storefront"),
      }),
    );
    return { archSeat, logAfter2 };
  });
  it("starts the single-area architect's session in the project worktree", async () => {
    await singleAreaArch();
  });

  it("starts the single-area lead's session", async () => {
    const binPath = inject("telarBin");
    const { world } = await singleArea();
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

    const pass3Log = readLog(world.acp.log).slice(logAfter2.length);
    expect(acpSessionSeats(pass3Log), pass3Log).toContain(`acme/${leadSeat}`);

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
