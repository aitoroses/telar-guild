import { cpSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  answer,
  bound,
  cause,
  compile,
  contract,
  fields,
  fromAnswer,
  installation,
  openChild,
  protocol,
  step,
  t,
  role as specRole,
} from "telar/spec";
import {
  ENGINEERING_TEXT_MAX,
  choiceKind,
  engineeringText,
  judgmentProtocol,
  ladder,
  stdBrief,
  typedRef,
  withRungLabels,
} from "telar/std";
import { describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  ACME_CONFIG,
  INSTALL_DIR,
  KICKOFF,
  MANUAL_ROLES,
  checkpoint,
  createHostScratch,
  refusalOf,
  runTelar,
  seatOf,
  teamConfigSource,
  type TelarRun,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-upgrade-v050-");

describe("guild host: pre-v0.5.0 and v0.4.0 upgrade paths", () => {
  const preV050Open = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "upgrade-refuse-open-judgment");
    const configDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const oldReviewer = withRungLabels(specRole("reviewer", { view: "blind" }), ["cheap"]);
    const oldArchitect = withRungLabels(specRole("architect", { view: "all" }), ["strong"]);
    const oldLadder = ladder([{ role: oldReviewer, label: "cheap", threshold: 0.9 }], {
      role: oldArchitect,
      label: "strong",
    });
    const oldClarity = judgmentProtocol({
      question: "clarity",
      questionVersion: "clarity/1",
      input: stdBrief,
      rationale: engineeringText(ENGINEERING_TEXT_MAX, "Why this option was chosen"),
      kind: choiceKind({
        options: ["yes", "missing"],
        evidenceRequired: false,
        typedRef,
        annotated: true,
      }),
      ...oldLadder,
    });
    const oldSpec = compile(
      installation({
        name: "guild",
        roles: [oldReviewer, oldArchitect],
        classes: [],
        root: oldClarity.protocol,
        protocols: [oldClarity.protocol],
        hooks: { send: "guild.send" },
        roster: {
          seating: {},
          caps: {},
          bindings: {
            reviewer: { by: "case" },
            architect: { by: "case" },
          },
          grants: {},
        },
      }),
    );

    // The old installation registers guild/runner/bb/1, so its reviewer seat runs on the bb runner.
    writeFileSync(
      path.join(root, "old-installation.ts"),
      `import { defineInstallation, defineRunner, type TelarSpecV1 } from "telar/spec";

export const spec = ${JSON.stringify(oldSpec)} as TelarSpecV1;
const bbRunner = defineRunner({
  id: "guild/runner/bb/1",
  options: { "~standard": { version: 1, vendor: "legacy", validate: (value) => ({ value }) } },
  wake: ({ ref }) => ({ ref: ref ?? "thread-1", state: "idle" }),
  poll: ({ ref }) => ({ ref, state: "idle" }),
  end: () => {},
});
const installation = defineInstallation({
  name: "guild",
  spec: () => spec,
  capabilities: [],
  runners: [bbRunner],
  fills: { "hook:guild.send": () => ({ allow: true }) },
});
export const declare = installation.declare;
export const call = installation.call;
export { installation as "guild" };
`,
      "utf8",
    );

    const oldConfigSource = `import { spec } from "../old-installation.ts";

export default {
  name: "acme",
  spec,
  seating: {
    runner: "guild/runner/bb/1",
    roles: {
      architect: { manual: true },
    },
  },
  initialCases: [
    {
      kind: "open",
      protocol: "clarity",
      scope: "pre-v050-clarity",
      data: {
        question: "clarity",
        questionVersion: "clarity/1",
        outcomes: ["yes", "missing"],
        input: {
          headline: "Approve rollout change",
          context: "Two suites target the old path while the new path is green.",
          ask: "Approve switching now or wait one cycle?",
          options: [
            { id: "switch-now", label: "Switch now", consequence: "Drops old path immediately." },
            { id: "wait", label: "Wait one cycle", consequence: "Keeps old path for one more release." },
          ],
          recommendation: { optionId: "switch-now", reason: "Zero traffic on the old path." },
          evidence: [],
          urgency: "normal",
        },
        subject: "pre-v050-ask",
      },
    },
  ],
};
`;
    const newConfigSource = teamConfigSource({
      ...ACME_CONFIG,
      initialCases: [KICKOFF],
      seating: { roles: { ...MANUAL_ROLES, area: { manual: true } } },
    });

    const configPath = path.join(configDir, "telar.config.ts");
    writeFileSync(configPath, oldConfigSource, "utf8");
    const upd1 = await runTelar(binPath, ["update"], configDir, home);
    expect(upd1.status, upd1.stderr).toBe(0);
    const oldCheck = await runTelar(binPath, ["check"], configDir, home);
    expect(oldCheck.status, oldCheck.stderr).toBe(0);
    const oldCasesHash = /cases ([0-9a-f]+)\)/.exec(oldCheck.stdout)?.[1];
    expect(oldCasesHash).toBeDefined();

    const oldPass1 = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(oldPass1.status, oldPass1.stderr).toBe(0);
    const status1 = await runTelar(binPath, ["status", "--json"], configDir, home);
    expect(status1.status, status1.stderr).toBe(0);
    const view1 = parseStatusView(status1);
    const cheapSeat = seatOf(view1, "reviewer");
    // The bb runner's wake holds the seat on its thread.
    expect(view1.holders.get(cheapSeat)).toEqual({ ref: "thread-1" });

    const cheapAnswerPath = path.join(root, "cheap-answer.json");
    writeFileSync(
      cheapAnswerPath,
      JSON.stringify({
        option: "yes",
        probability: 0.5,
        rationale: "Low confidence; escalate to strong architect rung.",
        cost: 0.001,
      }),
    );
    const cheapAnswered = await runTelar(
      binPath,
      ["answer", "c-000001", cheapAnswerPath],
      configDir,
      home,
      { TELAR_SEAT: `acme/${cheapSeat}` },
    );
    expect(cheapAnswered.status, cheapAnswered.stderr).toBe(0);

    const replayBeforeUpgrade = await runTelar(binPath, ["replay"], configDir, home);
    expect(replayBeforeUpgrade.status, replayBeforeUpgrade.stderr).toBe(0);
    expect(replayBeforeUpgrade.stdout).toContain("REPLAY_OK acme");
    return {
      root,
      configDir,
      home,
      configPath,
      oldConfigSource,
      newConfigSource,
      oldCasesHash,
      replayBeforeUpgrade,
    };
  });
  it("opens a pre-v0.5.0 case-bound clarity judgment and escalates it past the cheap reviewer rung", async () => {
    await preV050Open();
  });

  const preV050Closed = checkpoint(async () => {
    const binPath = inject("telarBin");
    const {
      root,
      configDir,
      home,
      configPath,
      oldConfigSource,
      newConfigSource,
      oldCasesHash,
      replayBeforeUpgrade,
    } = await preV050Open();
    writeFileSync(configPath, newConfigSource, "utf8");
    const expectAdoptionRefused = (run: TelarRun): void => {
      expect(refusalOf(run)?.code).toBe("ADOPTION_REFUSED");
      expect(refusalOf(run)?.message).toContain(
        `open cases on ${oldCasesHash} reject roster bindings: roster.bindings.architect.field: project is not a required string field of protocol clarity`,
      );
    };

    const refusedUpdate = await runTelar(binPath, ["update"], configDir, home);
    expect(refusedUpdate.status).not.toBe(0);
    expectAdoptionRefused(refusedUpdate);

    writeFileSync(configPath, oldConfigSource, "utf8");
    const replayAfterRefusal = await runTelar(binPath, ["replay"], configDir, home);
    expect(replayAfterRefusal.status, replayAfterRefusal.stderr).toBe(0);
    expect(replayAfterRefusal.stdout).toBe(replayBeforeUpgrade.stdout);
    const oldPass2 = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(oldPass2.status, oldPass2.stderr).toBe(0);
    const status2 = await runTelar(binPath, ["status", "--json"], configDir, home);
    expect(status2.status, status2.stderr).toBe(0);
    const strongArchSeat = seatOf(parseStatusView(status2), "architect");

    const strongAnswerPath = path.join(root, "strong-answer.json");
    writeFileSync(
      strongAnswerPath,
      JSON.stringify({
        option: "yes",
        probability: 0.95,
        rationale: "Brief is clear; close pre-v0.5.0 judgment.",
        cost: 0.02,
      }),
    );
    const strongAnswered = await runTelar(
      binPath,
      ["answer", "c-000001", strongAnswerPath],
      configDir,
      home,
      { TELAR_SEAT: `acme/${strongArchSeat}` },
    );
    expect(strongAnswered.status, strongAnswered.stderr).toBe(0);
    return { configDir, home, configPath, newConfigSource, oldCasesHash };
  });
  it("refuses upgrading to project-bound architect while a pre-v0.5.0 case-bound judgment is open, then closes it under the old rules", async () => {
    await preV050Closed();
  });

  it("auto-adopts the project-bound architect once the pre-v0.5.0 case-bound judgment closes", async () => {
    const binPath = inject("telarBin");
    const { configDir, home, configPath, newConfigSource, oldCasesHash } = await preV050Closed();
    writeFileSync(configPath, newConfigSource, "utf8");
    const adoptedUpdate = await runTelar(binPath, ["update"], configDir, home);
    expect(adoptedUpdate.status, adoptedUpdate.stderr).toBe(0);
    const adoptedCheck = await runTelar(binPath, ["check"], configDir, home);
    expect(adoptedCheck.status, adoptedCheck.stderr).toBe(0);
    const newCasesHash = /CHECKED acme .* cases ([0-9a-f]+)\)/.exec(adoptedCheck.stdout)?.[1];
    expect(newCasesHash).toBeDefined();
    expect(newCasesHash).not.toBe(oldCasesHash);
    expect(`${adoptedUpdate.stdout}\n${adoptedCheck.stdout}`).toContain(
      `cases ${oldCasesHash} -> ${newCasesHash}`,
    );

    const adoptedHost = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(adoptedHost.status, adoptedHost.stderr).toBe(0);
    expect(adoptedHost.stdout).toBe("");

    const finalStatus = await runTelar(binPath, ["status", "--json"], configDir, home);
    expect(finalStatus.status, finalStatus.stderr).toBe(0);
    const finalView = parseStatusView(finalStatus);
    const cosSeat = seatOf(finalView, "chief-of-staff");
    const userCase = await runTelar(binPath, ["case", "c-000003", "--json"], configDir, home, {
      TELAR_SEAT: `acme/${cosSeat}`,
    });
    expect(userCase.status, userCase.stderr).toBe(0);
    expect(JSON.parse(userCase.stdout)).toMatchObject({
      case: "c-000003",
      protocol: "conversation",
      spec: { version: newCasesHash },
    });

    const finalReplay = await runTelar(binPath, ["replay"], configDir, home);
    expect(finalReplay.status, finalReplay.stderr).toBe(0);
    expect(finalReplay.stdout).toContain("REPLAY_OK acme");
  });

  const openAreaOldHome = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "upgrade-refuse-open-area");
    const configDir = path.join(root, "acme");
    const home = path.join(root, "home");
    const archiveDir = path.join(root, "archive");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    mkdirSync(archiveDir, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const oldAreaRole = specRole("area", { view: "lineage" });
    const oldTopicRole = specRole("topic", { view: "lineage" });
    const oldReviewer = withRungLabels(specRole("reviewer", { view: "blind" }), ["cheap"]);
    const oldArchitect = withRungLabels(specRole("architect", { view: "all" }), ["strong"]);
    const oldLadder = ladder([{ role: oldReviewer, label: "cheap", threshold: 0.9 }], {
      role: oldArchitect,
      label: "strong",
    });
    const oldClarity = judgmentProtocol({
      question: "clarity",
      questionVersion: "clarity/1",
      input: stdBrief,
      rationale: engineeringText(ENGINEERING_TEXT_MAX, "Why this option was chosen"),
      kind: choiceKind({
        options: ["yes", "missing"],
        evidenceRequired: false,
        typedRef,
        annotated: true,
      }),
      ...oldLadder,
    });

    const convData = fields({
      area: t.string({ nonEmpty: true }),
      title: t.string({ nonEmpty: true }),
    });
    const convAnswer = contract(
      "v040-conversation-answer",
      t.union({
        Ask: { brief: stdBrief },
        Close: { reason: t.string({ nonEmpty: true }) },
      }),
    );
    const oldConversation = protocol("conversation", {
      states: ["talking", "checking-brief", "closed"],
      start: "talking",
      final: ["closed"],
      standing: ["talking"],
      data: convData,
      children: [oldClarity.protocol],
      steps: [
        step("ask-brief", {
          from: "talking",
          to: "checking-brief",
          needs: [answer(oldTopicRole, convAnswer, ["Ask"])],
          then: [
            openChild(oldClarity.protocol, {
              for: oldReviewer,
              data: {
                question: "clarity",
                questionVersion: "clarity/1",
                outcomes: ["yes", "missing"],
                input: fromAnswer("brief"),
                subject: cause.fact,
              },
            }),
          ],
        }),
        step("close-talking", {
          from: "talking",
          to: "closed",
          needs: [answer(oldTopicRole, convAnswer, ["Close"])],
        }),
        step("close-checking", {
          from: "checking-brief",
          to: "closed",
          needs: [answer(oldTopicRole, convAnswer, ["Close"])],
        }),
      ],
    });

    const areaData = fields({ area: t.string({ nonEmpty: true }) });
    const areaAnswer = contract(
      "v040-area-answer",
      t.union({
        OpenTopic: { title: t.string({ nonEmpty: true }) },
        Close: { reason: t.string({ nonEmpty: true }) },
      }),
    );
    const oldArea = protocol("area", {
      states: ["open", "closed"],
      start: "open",
      final: ["closed"],
      standing: ["open"],
      data: areaData,
      children: [oldConversation],
      steps: [
        step("open-topic", {
          from: "open",
          to: "open",
          needs: [answer(oldAreaRole, areaAnswer, ["OpenTopic"])],
          then: [
            openChild(oldConversation, {
              for: oldTopicRole,
              data: {
                area: areaData.area,
                title: fromAnswer("title"),
              },
            }),
          ],
          bound: bound("topics", { max: 500, onLimit: oldAreaRole }),
        }),
        step("close-area", {
          from: "open",
          to: "closed",
          needs: [answer(oldAreaRole, areaAnswer, ["Close"])],
        }),
      ],
    });

    const oldSpec = compile(
      installation({
        name: "guild",
        roles: [oldAreaRole, oldTopicRole, oldReviewer, oldArchitect],
        classes: [],
        root: oldArea,
        protocols: [oldArea, oldConversation, oldClarity.protocol],
        hooks: { send: "guild.send" },
        roster: {
          seating: {},
          caps: {},
          bindings: {
            area: { by: "ancestor", protocol: "area" },
            topic: { by: "case" },
            reviewer: { by: "case" },
            architect: { by: "case" },
          },
          grants: {},
        },
      }),
    );

    writeFileSync(
      path.join(root, "old-area-installation.mjs"),
      `export const spec = ${JSON.stringify(oldSpec)};
export const declare = {
  type: "declare",
  v: 1,
  name: "guild",
  capabilities: [],
  opens: [],
  fills: ["hook:guild.send"],
  wraps: [],
};
export function call(frame) {
  if (frame.point === "install:spec") return { type: "answer", id: frame.id, value: spec };
  if (frame.point === "install:views") return { type: "answer", id: frame.id, value: { views: [], problems: [], sqls: {} } };
  if (frame.point === "hook:guild.send") return { type: "answer", id: frame.id, value: { allow: true } };
  return { type: "answer", id: frame.id, value: [] };
}
export const guild = { name: "guild", declare, call };
`,
      "utf8",
    );

    const oldConfigSource = `import { spec } from "../old-area-installation.mjs";

export default {
  name: "acme",
  spec,
  seating: {
    roles: {
      area: { manual: true },
      topic: { manual: true },
      reviewer: { manual: true },
      architect: { manual: true },
    },
  },
  initialCases: [
    {
      kind: "open",
      protocol: "area",
      scope: "area:web",
      data: { area: "web" },
    },
  ],
};
`;

    const newConfigSource = teamConfigSource({
      ...ACME_CONFIG,
      initialCases: [KICKOFF],
      seating: { roles: { ...MANUAL_ROLES, area: { manual: true } } },
    });

    const configPath = path.join(configDir, "telar.config.ts");
    writeFileSync(configPath, oldConfigSource, "utf8");
    expect((await runTelar(binPath, ["update"], configDir, home)).status).toBe(0);
    const oldCheck = await runTelar(binPath, ["check"], configDir, home);
    expect(oldCheck.status, oldCheck.stderr).toBe(0);
    const oldCasesHash = /cases ([0-9a-f]+)\)/.exec(oldCheck.stdout)?.[1];
    expect(oldCasesHash).toBeDefined();

    const oldPass = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(oldPass.status, oldPass.stderr).toBe(0);
    const oldStatus = await runTelar(binPath, ["status", "--json"], configDir, home);
    expect(oldStatus.status, oldStatus.stderr).toBe(0);
    expect(parseStatusView(oldStatus).seats.map((s) => s.role)).toEqual(["area"]);

    const replayBeforeUpgrade = await runTelar(binPath, ["replay"], configDir, home);
    expect(replayBeforeUpgrade.status, replayBeforeUpgrade.stderr).toBe(0);
    expect(replayBeforeUpgrade.stdout).toContain("REPLAY_OK acme");
    expect(replayBeforeUpgrade.stdout).toContain(": 1 cases,");
    return {
      configDir,
      home,
      archiveDir,
      configPath,
      oldConfigSource,
      newConfigSource,
      oldCasesHash,
      replayBefore: replayBeforeUpgrade.stdout,
    };
  });
  it("hosts a v0.4.0-shaped home with only an open area case reaching clarity", async () => {
    await openAreaOldHome();
  });

  const openAreaRefused = checkpoint(async () => {
    const binPath = inject("telarBin");
    const old = await openAreaOldHome();
    const { configDir, home, configPath, oldConfigSource, newConfigSource, oldCasesHash } = old;
    writeFileSync(configPath, newConfigSource, "utf8");
    const expectAreaAdoptionRefused = (run: TelarRun): void => {
      expect(refusalOf(run)?.code).toBe("ADOPTION_REFUSED");
      expect(refusalOf(run)?.message).toContain(
        `open cases on ${oldCasesHash} reject roster bindings: roster.bindings.architect.field: project is not a required string field of protocol clarity`,
      );
    };

    const refusedUpdate = await runTelar(binPath, ["update"], configDir, home);
    expect(refusedUpdate.status).not.toBe(0);
    expectAreaAdoptionRefused(refusedUpdate);

    writeFileSync(configPath, oldConfigSource, "utf8");
    const replayAfterRefusal = await runTelar(binPath, ["replay"], configDir, home);
    expect(replayAfterRefusal.status, replayAfterRefusal.stderr).toBe(0);
    expect(replayAfterRefusal.stdout).toBe(old.replayBefore);
    return old;
  });
  it("refuses in-place upgrade on a v0.4.0-shaped home with only an open area case reaching clarity", async () => {
    await openAreaRefused();
  });

  it("refuses in-place upgrade on a v0.4.0-shaped home with only an open area case reaching clarity, and succeeds on a fresh home", async () => {
    const binPath = inject("telarBin");
    const { configDir, home, archiveDir, configPath, newConfigSource } = await openAreaRefused();
    for (const [label, dir] of [
      ["share", path.join(home, ".local", "share", "telar", "acme")],
      ["config", path.join(home, ".config", "telar", "acme")],
      ["state", path.join(home, ".local", "state", "telar", "acme")],
    ] as const) {
      if (existsSync(dir)) {
        renameSync(dir, path.join(archiveDir, label));
      }
    }
    expect(existsSync(path.join(archiveDir, "share", "trail.sqlite"))).toBe(true);

    writeFileSync(configPath, newConfigSource, "utf8");
    const freshUpdate = await runTelar(binPath, ["update"], configDir, home);
    expect(freshUpdate.status, freshUpdate.stderr).toBe(0);
    const freshCheck = await runTelar(binPath, ["check"], configDir, home);
    expect(freshCheck.status, freshCheck.stderr).toBe(0);
    expect(freshCheck.stdout).toContain("CHECKED acme");

    const freshHost = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(freshHost.status, freshHost.stderr).toBe(0);
    expect(freshHost.stdout).toBe("");

    const freshReplay = await runTelar(binPath, ["replay"], configDir, home);
    expect(freshReplay.status, freshReplay.stderr).toBe(0);
    expect(freshReplay.stdout).toContain("REPLAY_OK acme");
  });
});
