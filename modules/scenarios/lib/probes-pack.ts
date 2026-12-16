import {
  ack,
  answer,
  childrenEndedIn,
  compile,
  contract,
  engine,
  fields,
  guide,
  installation,
  message,
  protocol,
  step,
  t,
} from "telar/spec";
import { ENGINEERING_TEXT_MAX, defaultMissPolicy, engineeringText } from "telar/std";
import type { TelarScenarioV1 } from "telar/scenario";
import { scenario } from "telar/scenario";
import { areaId, testConfig, testConfigInput } from "../../config/index.ts";
import { MISSED_ACK } from "../../messages/index.ts";
import * as P from "../../protocols/index.ts";
import { guildInstallation, reviewer } from "../../protocols/index.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

function sharedBoundsProbe(): TelarScenarioV1 {
  const base = testConfigInput();
  const admitted = testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("alpha"), areaId("beta")] } : a,
    ),
    areas: [
      {
        id: areaId("alpha"),
        overrides: { maxExchangesPerConversation: 2 },
      },
      {
        id: areaId("beta"),
        overrides: { maxExchangesPerConversation: 50 },
      },
    ],
    projects: [],
  });
  return storyScenario({
    id: scenarioId("t5/guild-spec-check"),
    title: "Compiled guildInstallation passes pinned telar test",
    stories: [storyId("story-1")],
    origin: {
      kind: "compiled-from-config",
      config: admitted,
    },
  })
    .open(
      "$c1",
      {
        protocol: "conversation",
        data: {
          kind: "subject",
          title: "Check spec",
          doneWhen: "Admitted by telar",
          area: "beta",
          notes: [],
        },
      },
      { expect: { states: { $c1: "talking" }, phases: { $c1: "open" } } },
    )
    .build();
}

function missedAckExtraRoleAnswer(): TelarScenarioV1 {
  const reviewerNotice = message("reviewer-notice", {
    payload: contract("reviewer-notice-payload", {
      missing: engineeringText(
        ENGINEERING_TEXT_MAX,
        "What is missing from the Brief before it can reach the User",
      ),
    }),
    template: (payload) => guide`${payload.missing}`,
    ack: ack.read({
      within: 1_000,
      onMiss: defaultMissPolicy(MISSED_ACK, reviewer),
    }),
  });
  const spec = guildInstallation(testConfig(), {
    extraMessages: [reviewerNotice],
  });

  const doc: TelarScenarioV1 = {
    format: "telar.scenario/1",
    id: "t9/missed-ack-extra-role-answer",
    title: "A miss policy opens a missed-ack case that an extra responsible role can answer",
    spec,
    world: { clockStart: "2026-01-01T00:00:00Z" },
    steps: [
      {
        input: {
          kind: "open",
          protocol: "conversation",
          data: {
            kind: "subject",
            title: "Reviewer miss",
            doneWhen: "Done",
            area: "core",
            notes: [],
          },
          as: "c1",
        },
      },
      { input: { kind: "bind-seat", binding: "all", role: "chief-of-staff", as: "cos" } },
      {
        input: {
          kind: "message",
          case: "$c1",
          seat: "$cos",
          toRole: "chief-of-staff",
          messageKind: "reviewer-notice",
          payload: { missing: "Missing rollback plan" },
        },
      },
      { input: { kind: "clock", advanceMs: 1_001 } },
      {
        input: { kind: "clock", advanceMs: 1_001 },
        bind: { ma: { kind: "case", protocol: "missed-ack" } },
        expect: {
          states: { $ma: "handling" },
          trail: {
            scope: "step",
            contains: [{ kind: "case-opened", protocol: "missed-ack", for_role: "reviewer" }],
          },
        },
      },
      { input: { kind: "bind-seat", binding: "case", role: "reviewer", case: "$ma", as: "rev" } },
      {
        input: {
          kind: "answer",
          case: "$ma",
          seat: "$rev",
          payload: { _tag: "Handled", note: "Reviewer followed up on missed ack" },
        },
        expect: { states: { $ma: "closed" }, phases: { $ma: "closed" } },
      },
    ],
  };
  return doc;
}

function readingProofLowering(): TelarScenarioV1 {
  const proj = P.projectOutcomeConfig(testConfig());
  const nonEmpty = t.string({ nonEmpty: true });
  const data = fields({
    project: nonEmpty,
    round: nonEmpty,
    interruptedRound: engine(t.optional(nonEmpty)),
    interruptedHead: engine(t.optional(nonEmpty)),
    interruptedReader: engine(t.optional(nonEmpty)),
    seenBy: engine.byField(t.enum(["check", "judgment", "none"]), {
      field: "project",
      values: proj.seenBy,
      default: "none",
    }),
  });
  const parent = protocol("parent", {
    states: ["open", "done"],
    start: "open",
    final: ["done"],
    data,
    children: [P.readingProtocol],
    steps: [
      step("finish", {
        from: "open",
        to: "done",
        needs: [
          childrenEndedIn(P.readingProtocol, "ready", {
            where: { childField: "round", parentField: data.round },
            allowEmpty: false,
          }),
        ],
      }),
      step("drop", {
        from: "open",
        to: "done",
        needs: [
          answer(
            P.lead,
            contract("probe-parent-drop", {
              reason: engineeringText(
                2000,
                "Why the lead ends the probe parent without its readings",
              ),
            }),
          ),
        ],
      }),
    ],
  });
  const compiled = compile(
    installation({
      name: "t8-pr1-proof",
      roles: P.guildRoles.map(({ brief: _brief, ...r }) => r),
      classes: P.guildClasses,
      root: parent,
      protocols: [parent, P.readingProtocol, P.consultProtocol],
      roster: { seating: {}, caps: {} },
    }),
  );
  // A consult's decision records refer to schemas the conversation protocol declares.
  const guildSchemas = guildInstallation(testConfig()).schemas;
  const spec = { ...compiled, schemas: { ...guildSchemas, ...compiled.schemas } };

  const ref = { kind: "case", id: "sc-1", title: "Order proof scenario" };
  return scenario({
    id: scenarioId("t8/pr1-reading-proof-lowering"),
    title: "T8.1 proves byField projection, blind reading views, and where/ended-in",
    spec,
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$p",
      { protocol: "parent", data: { project: "demo-app", round: "r2" } },
      { expect: { data: { $p: { seenBy: "check" } } } },
    )
    .open("$r_old", {
      protocol: "reading",
      parent: "$p",
      forRole: "architect",
      data: {
        project: "demo-app",
        reader: "architect",
        round: "r1",
        head: "h1",
        changeKind: "new-shape",
      },
    })
    .open("$r_arch", {
      protocol: "reading",
      parent: "$p",
      forRole: "architect",
      data: {
        project: "demo-app",
        reader: "architect",
        round: "r2",
        head: "h2",
        changeKind: "new-shape",
      },
    })
    .open("$r_ver", {
      protocol: "reading",
      parent: "$p",
      forRole: "verifier",
      data: {
        project: "demo-app",
        reader: "verifier",
        round: "r2",
        head: "h2",
        changeKind: "new-shape",
      },
    })
    .open("$r_rev", {
      protocol: "reading",
      parent: "$p",
      forRole: "reviewer",
      data: {
        project: "demo-app",
        reader: "reviewer",
        round: "r2",
        head: "h2",
        changeKind: "new-shape",
      },
    })
    .bindSeat("$s_old", { binding: "case", role: "architect", case: "$r_old" })
    .bindSeat("$s_arch", { binding: "case", role: "architect", case: "$r_arch" })
    .bindSeat(
      "$s_ver",
      { binding: "case", role: "verifier", case: "$r_ver" },
      {
        expect: {
          views: {
            $s_ver: {
              visibleCases: ["$r_ver", "$p"],
              hiddenCases: ["$r_arch", "$r_rev"],
            },
          },
        },
      },
    )
    .bindSeat("$s_rev", { binding: "case", role: "reviewer", case: "$r_rev" })
    .bindSeat("$wrong", { binding: "case", role: "verifier", case: "$r_arch" })
    .answer(
      { case: "$r_arch", seat: "$wrong", payload: { _tag: "Ready", findings: [] } },
      { expect: { result: { ok: false, code: "WRONG_ROLE" } } },
    )
    .answer(
      { case: "$r_old", seat: "$s_old", payload: { _tag: "Reopen", findings: [] } },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/findings", code: "too-short" }],
          },
        },
      },
    )
    .answer(
      {
        case: "$r_old",
        seat: "$s_old",
        payload: {
          _tag: "Reopen",
          findings: [
            {
              title: "Missing continuation",
              kind: "contract-violation",
              basis: "Process every page",
              impact: "Later pages are missing",
              detail: "On two pages only the first page is read",
              evidence: [],
            },
          ],
        },
      },
      { expect: { states: { $r_old: "reopen" } } },
    )
    .answer(
      { case: "$r_arch", seat: "$s_arch", payload: { _tag: "Ready", findings: [] } },
      { expect: { states: { $r_arch: "ready", $p: "open" } } },
    )
    .answer(
      { case: "$r_ver", seat: "$s_ver", payload: { _tag: "Ready", findings: [], ran: [ref] } },
      { expect: { states: { $r_ver: "ready", $p: "open" } } },
    )
    .answer(
      {
        case: "$r_rev",
        seat: "$s_rev",
        payload: { _tag: "Ready", findings: [], testFindings: [], priorResolutions: [] },
      },
      { expect: { states: { $r_rev: "ready", $p: "done" }, phases: { $p: "closed" } } },
    )
    .build();
}

export function buildProbeScenarios(): readonly NamedScenarioFile[] {
  return [
    { fileName: "t5-guild-spec-check.scenario.json", scenario: sharedBoundsProbe() },
    { fileName: "t9-missed-ack-lead-answer.scenario.json", scenario: missedAckExtraRoleAnswer() },
    { fileName: "t8-pr1-reading-proof-lowering.scenario.json", scenario: readingProofLowering() },
  ];
}
