import type { TelarSpecV1 } from "telar/spec";
import { testConfig } from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import {
  READY_BREAK,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  driveToBuilding,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Supplementary scenarios for ADR 0108 covering escalated outcome Await, awaiting escape hatches
// on reading and delegation, and live upcasting of outcome.awaitFrom, reading.awaits, and
// delegation.awaits.

type Rec = Record<string, unknown>;

const BETA = "beta";
const ALPHA = "alpha";
const cfg = outcomeConfig([{ id: BETA }, { id: ALPHA }]);

const SIBLING = {
  protocol: "outcome",
  scope: ALPHA,
  data: {
    project: ALPHA,
    title: "Sibling outcome",
    doneWhen: "Checks green and observed",
    subtraction: "Remove superseded code path",
  },
} as const;
const withdraw = { _tag: "Withdraw", reason: "Sibling done" } as const;

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const rec = (value: unknown): Rec => {
  if (!isRec(value)) throw new Error("await-every-debt: expected object in spec");
  return value;
};
const list = (value: unknown): Rec[] => {
  if (!Array.isArray(value) || !value.every(isRec)) {
    throw new Error("await-every-debt: expected object array in spec");
  }
  return value;
};
const strings = (value: unknown): string[] => {
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) {
    throw new Error("await-every-debt: expected string array in spec");
  }
  return value;
};
const isSpec = (value: unknown): value is TelarSpecV1 =>
  isRec(value) && isRec(value["protocols"]) && isRec(value["schemas"]);

/** Current federated spec patched back to pre-ADR-0108 shapes for outcome, reading, delegation. */
function preAdr0108Spec(base: TelarSpecV1): TelarSpecV1 {
  const copy: unknown = JSON.parse(JSON.stringify(base));
  if (!isSpec(copy)) throw new Error("await-every-debt: invalid spec");
  const protocols = rec(rec(copy)["protocols"]);
  const schemas = rec(rec(copy)["schemas"]);

  // outcome without awaitFrom (building-only await/awaited)
  const outcome = rec(protocols["outcome"]);
  delete outcome["upcaster"];
  outcome["steps"] = list(outcome["steps"])
    .filter((s) => {
      const name = String(s["name"]);
      if (name === "cancel-await") return false;
      if (name === "await" || name === "awaited" || name === "stop-awaiting") return true;
      return String(s["from"]) !== "awaiting" && String(s["to"]) !== "awaiting";
    })
    .map((s) => ({
      ...s,
      needs: list(s["needs"] ?? []).filter(
        (n) =>
          !(
            n["kind"] === "check" &&
            isRec(n["args"]) &&
            isRec(n["args"]["left"]) &&
            n["args"]["left"]["$field"] === "awaitFrom"
          ),
      ),
      then: list(s["then"] ?? []).filter((t) => String(t["targetField"]) !== "awaitFrom"),
    }));
  delete rec(rec(schemas["outcome-data"])["fields"])["awaitFrom"];
  delete rec(outcome["engineManagedFields"])["awaitFrom"];

  // reading and delegation without awaits / awaitReason / awaiting states
  for (const [name, dataName] of [
    ["reading", "reading-data"],
    ["delegation", "delegation-data"],
  ] as const) {
    const proto = rec(protocols[name]);
    delete proto["upcaster"];
    proto["states"] = strings(proto["states"]).filter((st) => !st.startsWith("awaiting"));
    proto["steps"] = list(proto["steps"]).filter(
      (s) => !String(s["from"]).startsWith("awaiting") && !String(s["to"]).startsWith("awaiting"),
    );
    const fields = rec(rec(schemas[dataName])["fields"]);
    const managed = rec(proto["engineManagedFields"]);
    delete fields["awaits"];
    delete fields["awaitReason"];
    delete managed["awaits"];
    delete managed["awaitReason"];
  }
  return copy;
}

export function buildAwaitEveryDebtScenarios(): readonly NamedScenarioFile[] {
  const escalatedAwaits = driveToBuilding({
    id: "guild/story-12-escalated-outcome-await-wakes-chief-of-staff",
    title:
      "Story 12: chief of staff's Await on an escalated outcome parks it owing nothing, and the awaited sibling's end returns it to escalated",
    stories: ["story-12"],
    config: cfg,
    project: BETA,
    design: SMALL_DESIGN,
  })
    .open("$o2", SIBLING, { expect: { states: { $o2: "designing" } } })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Stop", question: "Premise needs review" } },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Resolving on outcome" },
      },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "Await", cases: ["$o2"], reason: "Wait for sibling before deciding" },
      },
      {
        expect: {
          states: { $o1: "awaiting" },
          data: { $o1: { awaits: ["$o2"], awaitFrom: "escalated" } },
          debts: { $o1: {} },
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$user", payload: withdraw },
      {
        expect: {
          states: { $o2: "withdrawn", $o1: "escalated" },
          data: { $o1: { awaits: [] } },
          seatDebts: { $cos: [{ case: "$o1", shape: "outcome-escalation-resolution" }] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: { _tag: "EndEscalation", reason: "Closing unmerged" } },
      { expect: { states: { $o1: "escalation-closed" } } },
    )
    .build();

  const readingEscapeHatch = driveToReading({
    id: "guild/story-15-lead-abandons-unendable-awaiting-reading",
    title:
      "Story 15: the lead abandons an awaiting reading whose wait can never end, clearing awaits",
    stories: ["story-15"],
    config: cfg,
    project: BETA,
    design: { ...SMALL_DESIGN, changeKind: "same-shape" },
  })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .open("$o2", SIBLING, { expect: { states: { $o2: "designing" } } })
    .answer(
      {
        case: "$r_rev",
        seat: "$rev_r",
        payload: { _tag: "Await", cases: ["$o2"], reason: "Blocked on sibling" },
      },
      {
        expect: {
          states: { $r_rev: "awaiting-reviewer" },
          data: { $r_rev: { awaits: ["$o2"] } },
          debts: { $r_rev: {} },
        },
      },
    )
    .answer(
      { case: "$r_rev", seat: "$lead", payload: { reason: "Awaited case will never end" } },
      {
        expect: {
          states: { $r_rev: "abandoned", $o2: "designing" },
          data: { $r_rev: { awaits: [] } },
        },
      },
    )
    .build();

  const delegationEscapeHatch = storyScenario({
    id: scenarioId("guild/story-15-chief-closes-unendable-awaiting-delegation"),
    title:
      "Story 15: the chief of staff closes an awaiting delegation whose wait can never end, clearing awaits",
    stories: [storyId("story-15")],
    origin: { kind: "compiled-from-config", config: testConfig({ federation: true }) },
  })
    .open("$c1", {
      protocol: "conversation",
      data: { kind: "subject", area: "core", title: "Release", doneWhen: "Done", notes: [] },
    })
    .open("$c2", {
      protocol: "conversation",
      data: { kind: "subject", area: "core", title: "Never closes", doneWhen: "Done", notes: [] },
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Delegate",
          targetInstance: "telar",
          targetCase: "c-000012",
          title: "Ship v0.13.0",
          summary: "Track remote case",
        },
      },
      { bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") } },
    )
    .worldEvent(
      {
        kind: "check",
        check: "instance.case",
        args: { instance: "telar", case: "c-000012", failStates: ["escalated", "waiting-on-you"] },
        ok: false,
      },
      { expect: { states: { $d1: "attention" } } },
    )
    .answer(
      {
        case: "$d1",
        seat: "$cos",
        payload: { _tag: "Await", cases: ["$c2"], reason: "Wait for prerequisite" },
      },
      {
        expect: {
          states: { $d1: "awaiting" },
          data: { $d1: { awaits: ["$c2"] } },
          debts: { $d1: {} },
        },
      },
    )
    .answer(
      { case: "$d1", seat: "$cos", payload: { _tag: "CloseDelegation", resolution: "Cancelled" } },
      { expect: { states: { $d1: "done", $c2: "talking" }, data: { $d1: { awaits: [] } } } },
    )
    .build();

  const fedCfg = testConfig({ federation: true });
  const targetSpec = guildInstallation(fedCfg);
  const oldSpec = preAdr0108Spec(targetSpec);
  const upcastAll = storyScenario({
    id: scenarioId("guild/story-12-upcast-outcome-awaitfrom-reading-and-delegation-awaits"),
    title:
      "Story 12: an awaiting outcome without awaitFrom, an open reading without awaits, and an open delegation without awaits all upcast cleanly on adoption",
    stories: [storyId("story-12")],
    origin: { kind: "plugin-config", config: fedCfg, spec: oldSpec },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: "demo-app",
        data: {
          project: "demo-app",
          title: "Awaiting outcome before awaitFrom",
          doneWhen: "Done",
          subtraction: "Remove old code",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: "demo-app",
        data: {
          project: "demo-app",
          title: "Outcome with open reading before awaits",
          doneWhen: "Done",
          subtraction: "Remove old code",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .open("$c1", {
      protocol: "conversation",
      data: { kind: "subject", area: "core", title: "Fed", doneWhen: "Done", notes: [] },
    })
    .bindSeat("$arch", { binding: "field", role: "architect", field: "project", value: "demo-app" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "demo-app" })
    .bindSeat("$b1", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .answer({
      case: "$o1",
      seat: "$arch",
      payload: { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" },
    })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      {
        case: "$o1",
        seat: "$b1",
        payload: {
          _tag: "Await",
          cases: ["$c1"],
          reason: "Waiting on conversation",
          decisions: [],
        },
      },
      { expect: { states: { $o1: "awaiting" } } },
    )
    .answer({
      case: "$o2",
      seat: "$arch",
      payload: { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" },
    })
    .answer({ case: "$o2", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      {
        case: "$o2",
        seat: "$b2",
        payload: {
          _tag: "Built",
          decisions: [],
          repo: "demo-repo",
          head: "head-u1",
          prodChangedLines: 50,
          totalChangedLines: 80,
          removedLines: 10,
          realStartCheck: { command: "just check", result: "ok" },
        },
      },
      {
        bind: { $r2: bindChildOn("$o2", "reading", "reviewer") },
        expect: { states: { $o2: "reading", $r2: "reading-reviewer" } },
      },
    )
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
    .answer(
      {
        case: "$c1",
        seat: "$cos",
        payload: {
          _tag: "Delegate",
          targetInstance: "telar",
          targetCase: "c-000012",
          title: "Track remote",
          summary: "Track before awaits",
        },
      },
      { bind: { $d1: bindChildOn("$c1", "delegation", "chief-of-staff") } },
    )
    .worldEvent(
      {
        kind: "check",
        check: "instance.case",
        args: { instance: "telar", case: "c-000012", failStates: ["escalated", "waiting-on-you"] },
        ok: false,
      },
      { expect: { states: { $d1: "attention" } } },
    )
    .adopt(
      { spec: targetSpec },
      {
        expect: {
          states: { $o1: "awaiting", $r2: "reading-reviewer", $d1: "attention" },
          data: {
            $o1: { awaitFrom: "building", awaits: ["$c1"] },
            $r2: { awaits: [] },
            $d1: { awaits: [] },
          },
        },
      },
    )
    // Upcasted reading and delegation can now Await, and upcasted outcome wakes back to building.
    .answer(
      {
        case: "$r2",
        seat: "$rev2",
        payload: { _tag: "Await", cases: ["$d1"], reason: "Wait for delegation" },
      },
      { expect: { states: { $r2: "awaiting-reviewer" }, data: { $r2: { awaits: ["$d1"] } } } },
    )
    .answer(
      { case: "$d1", seat: "$cos", payload: { _tag: "CloseDelegation", resolution: "Done" } },
      {
        expect: { states: { $d1: "done", $r2: "reading-reviewer" }, data: { $r2: { awaits: [] } } },
      },
    )
    .answer(
      { case: "$r2", seat: "$rev2", payload: READY_BREAK },
      { expect: { states: { $r2: "ready" } } },
    )
    .answer(
      { case: "$c1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Done" } },
      { expect: { states: { $c1: "closed", $o1: "building" }, data: { $o1: { awaits: [] } } } },
    )
    .build();

  const withdrawFromAwaiting = storyScenario({
    id: scenarioId("guild/story-12-withdraw-from-awaiting-matches-prebuild-rules"),
    title:
      "Story 12: Withdraw directly ends an awaiting outcome from designing or shaped without restoring debt, and is refused once building starts",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$sib", SIBLING, { expect: { states: { $sib: "designing" } } })
    .open(
      "$o_des",
      {
        protocol: "outcome",
        scope: BETA,
        data: {
          project: BETA,
          title: "Designing outcome parked on sibling",
          doneWhen: "Done",
          subtraction: "Remove old code",
        },
      },
      { expect: { states: { $o_des: "designing" } } },
    )
    .open(
      "$o_shp",
      {
        protocol: "outcome",
        scope: BETA,
        data: {
          project: BETA,
          title: "Shaped outcome parked on sibling",
          doneWhen: "Done",
          subtraction: "Remove old code",
        },
      },
      { expect: { states: { $o_shp: "designing" } } },
    )
    .open(
      "$o_bld",
      {
        protocol: "outcome",
        scope: BETA,
        data: {
          project: BETA,
          title: "Building outcome parked on sibling",
          doneWhen: "Done",
          subtraction: "Remove old code",
        },
      },
      { expect: { states: { $o_bld: "designing" } } },
    )
    .bindSeat("$arch", { binding: "field", role: "architect", field: "project", value: BETA })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: BETA })
    .bindSeat("$b_bld", { binding: "case", role: "builder", case: "$o_bld" })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$o_des",
        seat: "$arch",
        payload: { _tag: "Await", cases: ["$sib"], reason: "Waiting on sibling", decisions: [] },
      },
      {
        expect: {
          states: { $o_des: "awaiting" },
          data: { $o_des: { awaitFrom: "designing", awaits: ["$sib"] } },
        },
      },
    )
    .answer(
      {
        case: "$o_des",
        seat: "$cos",
        payload: { _tag: "Withdraw", reason: "Mistaken order while designing awaited" },
      },
      {
        expect: {
          states: { $o_des: "withdrawn", $sib: "designing" },
          data: {
            $o_des: { awaits: [], abandonedReason: "Mistaken order while designing awaited" },
          },
        },
      },
    )
    .answer({
      case: "$o_shp",
      seat: "$arch",
      payload: { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" },
    })
    .answer(
      {
        case: "$o_shp",
        seat: "$lead",
        payload: { _tag: "Await", cases: ["$sib"], reason: "Waiting on sibling", decisions: [] },
      },
      {
        expect: {
          states: { $o_shp: "awaiting" },
          data: { $o_shp: { awaitFrom: "shaped", awaits: ["$sib"] } },
        },
      },
    )
    .answer(
      {
        case: "$o_shp",
        seat: "$cos",
        payload: { _tag: "Withdraw", reason: "Mistaken order while shaped awaited" },
      },
      {
        expect: {
          states: { $o_shp: "withdrawn", $sib: "designing" },
          data: {
            $o_shp: { awaits: [], abandonedReason: "Mistaken order while shaped awaited" },
          },
        },
      },
    )
    .answer({
      case: "$o_bld",
      seat: "$arch",
      payload: { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" },
    })
    .answer({ case: "$o_bld", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      {
        case: "$o_bld",
        seat: "$b_bld",
        payload: { _tag: "Await", cases: ["$sib"], reason: "Waiting on sibling", decisions: [] },
      },
      {
        expect: {
          states: { $o_bld: "awaiting" },
          data: { $o_bld: { awaitFrom: "building", awaits: ["$sib"] } },
        },
      },
    )
    .answer(
      {
        case: "$o_bld",
        seat: "$cos",
        payload: { _tag: "Withdraw", reason: "Too late once building started" },
      },
      {
        expect: {
          result: { ok: false },
          states: { $o_bld: "awaiting" },
          data: { $o_bld: { awaits: ["$sib"] } },
        },
      },
    )
    .build();

  return [
    { fileName: "await-every-debt-escalated-outcome.scenario.json", scenario: escalatedAwaits },
    {
      fileName: "await-every-debt-reading-escape-hatch.scenario.json",
      scenario: readingEscapeHatch,
    },
    {
      fileName: "await-every-debt-delegation-escape-hatch.scenario.json",
      scenario: delegationEscapeHatch,
    },
    { fileName: "await-every-debt-upcasts.scenario.json", scenario: upcastAll },
    {
      fileName: "await-every-debt-withdraw-from-awaiting.scenario.json",
      scenario: withdrawFromAwaiting,
    },
  ];
}
