import { answer, contract, fields, guide, protocol, step, t, type AnyProtocol } from "telar/spec";
import {
  PROMOTED_GUILD_CHECKS,
  guildCheck,
  guildInstallation,
  lead,
  type GatePromotion,
} from "../../protocols/index.ts";
import { decisions } from "../../queries/index.ts";
import { ciGreen } from "./outcome-checks.ts";
import { bindChildOn, driveToMerging, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const PROJECT = "beta";
const REPO = "beta-svc";
const PROBE_PROTOCOL = "advisory-probe";
const PROBE_CHECK_ID = "guild.probe-new-gate";

const nonEmpty = t.string({ nonEmpty: true });
const probeInput = contract("advisory-probe-check", { target: nonEmpty });
const probeComplete = contract(
  "advisory-probe-complete",
  t.tagged("Complete", {}, { description: "Complete the probe case", audience: "agent" }),
);
const probeData = fields({
  project: nonEmpty,
  target: nonEmpty,
});

function probeProtocol(promotedChecks?: Readonly<Record<string, GatePromotion>>): AnyProtocol {
  const probeGate = guildCheck(
    PROBE_CHECK_ID,
    {
      input: probeInput,
      guide: guide`Observe ${probeInput.fields.target} through guild.probe-new-gate.`,
    },
    promotedChecks !== undefined ? { promotedChecks } : undefined,
  );
  return protocol(PROBE_PROTOCOL, {
    states: ["checking", "done"],
    start: "checking",
    final: ["done"],
    data: probeData,
    guide: guide`Minimal protocol proving new guildCheck gates default to advisory and gate only after promotion.`,
    steps: [
      step("complete", {
        from: "checking",
        to: "done",
        needs: [answer(lead, probeComplete), probeGate({ target: probeData.target })],
      }),
    ],
  });
}

const PROMOTED_EVIDENCE = [
  { kind: "case", id: "c-000002", title: "Real passing probe case" },
] as const;
const promotedRegistry: Readonly<Record<string, GatePromotion>> = {
  ...PROMOTED_GUILD_CHECKS,
  [PROBE_CHECK_ID]: {
    kind: "promoted",
    case: "c-000003",
    decision: "f-000015#0",
    evidence: PROMOTED_EVIDENCE,
  },
};

const convData = {
  protocol: "conversation",
  data: {
    kind: "subject",
    title: "Gate promotion review",
    doneWhen: "Decide whether the advisory gate should be promoted",
    area: PROJECT,
    notes: [],
  },
} as const;

export function buildGateAdvisoryProofScenarios(): readonly NamedScenarioFile[] {
  const cfg = outcomeConfig([{ id: "beta" }]);
  const advisoryProbe = probeProtocol();
  const promotedSpec = guildInstallation(cfg, {
    extraProtocols: [probeProtocol(promotedRegistry)],
    promotedChecks: promotedRegistry,
  });

  const brokenDoesNotBlock = storyScenario({
    id: scenarioId("guild/advisory-broken-new-check-does-not-block-case"),
    title:
      "A new advisory check whose verdict fails is recorded and the guarded step and case still complete",
    stories: [storyId("story-17")],
    origin: { kind: "compiled-from-config", config: cfg, extraProtocols: [advisoryProbe] },
  })
    .open(
      "$p1",
      { protocol: PROBE_PROTOCOL, scope: PROJECT, data: { project: PROJECT, target: "v1" } },
      { expect: { states: { $p1: "checking" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .worldEvent(
      { kind: "check", check: PROBE_CHECK_ID, args: { target: "v1" }, ok: false },
      {
        expect: {
          states: { $p1: "checking" },
          trail: {
            contains: [{ kind: "check-observed", case: "$p1", check: PROBE_CHECK_ID, ok: false }],
          },
        },
      },
    )
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Complete" } },
      { expect: { states: { $p1: "done" }, phases: { $p1: "closed" } } },
    )
    .build();

  const unobservedDoesNotBlock = storyScenario({
    id: scenarioId("guild/advisory-unobserved-new-check-does-not-block-case"),
    title:
      "A new advisory check that is never observed is recorded and the guarded step and case still complete",
    stories: [storyId("story-17")],
    origin: { kind: "compiled-from-config", config: cfg, extraProtocols: [advisoryProbe] },
  })
    .open(
      "$p1",
      { protocol: PROBE_PROTOCOL, scope: PROJECT, data: { project: PROJECT, target: "v2" } },
      { expect: { states: { $p1: "checking" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Complete" } },
      {
        expect: {
          states: { $p1: "done" },
          phases: { $p1: "closed" },
          trail: { absent: [{ kind: "check-observed", check: PROBE_CHECK_ID }] },
        },
      },
    )
    .build();

  const promotionWithoutEvidenceRefused = storyScenario({
    id: scenarioId("guild/advisory-promotion-without-evidence-is-refused"),
    title:
      "A gate promotion with empty evidence is refused at admission and the check stays advisory",
    stories: [storyId("story-17")],
    origin: { kind: "compiled-from-config", config: cfg, extraProtocols: [advisoryProbe] },
  })
    .open("$conv", convData, { expect: { states: { $conv: "talking" } } })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$arch", { binding: "field", role: "architect", field: "project", value: PROJECT })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .answer(
      {
        case: "$conv",
        seat: "$cos",
        payload: {
          _tag: "ProposeGatePromotion",
          project: PROJECT,
          check: PROBE_CHECK_ID,
          title: "Promote probe gate",
          rationale: "Evaluate whether probe gate has real passes",
        },
      },
      {
        bind: { $gp: bindChildOn("$conv", "gate-promotion") },
        expect: { states: { $conv: "talking", $gp: "reviewing" } },
      },
    )
    .answer(
      {
        case: "$gp",
        seat: "$arch",
        payload: {
          _tag: "Promote",
          decisions: [
            {
              decision: `Promote ${PROBE_CHECK_ID}`,
              why: "Premature promotion without passes",
              evidence: [],
            },
          ],
        },
      },
      { expect: { result: { ok: false }, states: { $gp: "reviewing" } } },
    )
    .answer(
      { case: "$gp", seat: "$arch", payload: { _tag: "Promote", decisions: [] } },
      { expect: { result: { ok: false }, states: { $gp: "reviewing" } } },
    )
    .answer(
      {
        case: "$gp",
        seat: "$arch",
        payload: {
          _tag: "Promote",
          decisions: [
            {
              decision: `Promote ${PROBE_CHECK_ID}`,
              why: "Non-case evidence ref must be refused",
              evidence: [{ kind: "pr", id: "220", title: "Not a case ref" }],
            },
          ],
        },
      },
      { expect: { result: { ok: false }, states: { $gp: "reviewing" } } },
    )
    .answer(
      {
        case: "$gp",
        seat: "$arch",
        payload: {
          _tag: "KeepAdvisory",
          reason: "No real passing cases observed yet",
          decisions: [],
        },
      },
      {
        expect: {
          states: { $gp: "kept-advisory" },
          phases: { $gp: "closed" },
          data: {
            $gp: {
              verdict: "kept-advisory",
              reason: "No real passing cases observed yet",
            },
          },
        },
      },
    )
    .open(
      "$p1",
      { protocol: PROBE_PROTOCOL, scope: PROJECT, data: { project: PROJECT, target: "v3" } },
      { expect: { states: { $p1: "checking" } } },
    )
    .worldEvent(
      { kind: "check", check: PROBE_CHECK_ID, args: { target: "v3" }, ok: false },
      { expect: { states: { $p1: "checking" } } },
    )
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Complete" } },
      { expect: { states: { $p1: "done" }, phases: { $p1: "closed" } } },
    )
    .build();

  const promotionWithEvidenceGates = storyScenario({
    id: scenarioId("guild/advisory-promotion-with-evidence-makes-check-gate"),
    title:
      "The architect records a promotion with a typed ref to real passing work, the check gates, and a failing verdict then blocks the step",
    stories: [storyId("story-17")],
    origin: { kind: "compiled-from-config", config: cfg, extraProtocols: [advisoryProbe] },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$conv", convData, { expect: { states: { $conv: "talking" } } })
    .open(
      "$p1",
      { protocol: PROBE_PROTOCOL, scope: PROJECT, data: { project: PROJECT, target: "v1" } },
      { expect: { states: { $p1: "checking" } } },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$arch", { binding: "field", role: "architect", field: "project", value: PROJECT })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .worldEvent({ kind: "check", check: PROBE_CHECK_ID, args: { target: "v1" }, ok: true })
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Complete" } },
      { expect: { states: { $p1: "done" }, phases: { $p1: "closed" } } },
    )
    .answer(
      {
        case: "$conv",
        seat: "$cos",
        payload: {
          _tag: "ProposeGatePromotion",
          project: PROJECT,
          check: PROBE_CHECK_ID,
          title: "Promote probe gate after real pass",
          rationale: "Real passing case verified the check",
        },
      },
      {
        bind: { $gp: bindChildOn("$conv", "gate-promotion") },
        expect: { states: { $conv: "talking", $gp: "reviewing" } },
      },
    )
    .answer(
      {
        case: "$gp",
        seat: "$arch",
        payload: {
          _tag: "Promote",
          decisions: [
            {
              decision: `Promote ${PROBE_CHECK_ID} to gating`,
              why: "Observed clean real pass on beta",
              evidence: [...PROMOTED_EVIDENCE],
            },
          ],
        },
      },
      {
        expect: {
          states: { $gp: "promoted" },
          phases: { $gp: "closed" },
          data: { $gp: { verdict: "promoted" } },
        },
      },
    )
    .adopt({ spec: promotedSpec })
    .open(
      "$p2",
      { protocol: PROBE_PROTOCOL, scope: PROJECT, data: { project: PROJECT, target: "v2" } },
      { expect: { states: { $p2: "checking" } } },
    )
    .worldEvent(
      { kind: "check", check: PROBE_CHECK_ID, args: { target: "v2" }, ok: false },
      {
        expect: {
          states: { $p2: "checking" },
          trail: {
            contains: [{ kind: "check-observed", case: "$p2", check: PROBE_CHECK_ID, ok: false }],
          },
        },
      },
    )
    .answer(
      { case: "$p2", seat: "$lead", payload: { _tag: "Complete" } },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $p2: "checking" } } },
    )
    .worldEvent({ kind: "check", check: PROBE_CHECK_ID, args: { target: "v2" }, ok: true })
    .answer(
      { case: "$p2", seat: "$lead", payload: { _tag: "Complete" } },
      { expect: { states: { $p2: "done" }, phases: { $p2: "closed" } } },
    )
    .build();

  const establishedStillBlocks = driveToMerging({
    id: "guild/advisory-established-check-still-blocks",
    title: "An established guild check such as ci.green still blocks its step when it fails",
    stories: ["story-17"],
    config: cfg,
    project: PROJECT,
    head: "head-est-1",
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "merging" } } },
    )
    .worldEvent(ciGreen(REPO, "head-est-1", false), {
      expect: { states: { $o1: "ci-failed" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } },
      { expect: { result: { ok: false }, states: { $o1: "ci-failed" } } },
    )
    .build();

  return [
    {
      fileName: "747-advisory-broken-new-check-does-not-block-case.scenario.json",
      scenario: brokenDoesNotBlock,
    },
    {
      fileName: "748-advisory-unobserved-new-check-does-not-block-case.scenario.json",
      scenario: unobservedDoesNotBlock,
    },
    {
      fileName: "749-advisory-promotion-without-evidence-is-refused.scenario.json",
      scenario: promotionWithoutEvidenceRefused,
    },
    {
      fileName: "750-advisory-promotion-with-evidence-makes-check-gate.scenario.json",
      scenario: promotionWithEvidenceGates,
      queryProofs: [
        {
          view: decisions,
          args: { case: "c-000003" },
          rows: [
            {
              ts: 1767225600000,
              case: "c-000003",
              role: "architect",
              id: "f-000015#0",
              decision: `Promote ${PROBE_CHECK_ID} to gating`,
              why: "Observed clean real pass on beta",
              evidence: [...PROMOTED_EVIDENCE],
              supersedes: null,
            },
          ],
        },
      ],
    },
    {
      fileName: "751-advisory-established-check-still-blocks.scenario.json",
      scenario: establishedStillBlocks,
    },
  ];
}
