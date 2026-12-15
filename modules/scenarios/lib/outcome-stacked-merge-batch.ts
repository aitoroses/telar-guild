import type { TelarSpecV1 } from "telar/spec";
import type { AdmittedGuildConfig } from "../../config/index.ts";
import { READY_BREAK, SMALL_DESIGN, bindChildOn } from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import {
  PRE_MERGE_AUTHORITY,
  PROJECT,
  RECONCILE_PAYLOAD,
  REPO,
  legacyPreStackSpec,
  preMergePrStubs,
  type NetStub,
} from "./outcome-stacked-merge-fixtures.ts";

export interface StackedBatchEntry {
  readonly label: string;
  readonly repo?: string;
  readonly head: string;
  readonly prNumber: number;
  readonly finalHead: string;
  readonly squash: string;
  readonly postMergeNetwork: readonly NetStub[];
  readonly expectOutcome: "refused" | "release-waiting";
}

function batchOpenData(label: string) {
  return {
    protocol: "outcome" as const,
    scope: PROJECT,
    data: {
      project: PROJECT,
      title: label,
      doneWhen: "Verified through main CI and published release",
      subtraction: "Remove manual reconciliation workaround",
    },
  };
}

function batchBuiltPayload(entry: StackedBatchEntry) {
  return {
    _tag: "Built" as const,
    repo: entry.repo ?? REPO,
    head: entry.head,
    prodChangedLines: 140,
    totalChangedLines: 140,
    removedLines: 20,
    realStartCheck: { command: "just check", result: "passed" },
    decisions: [],
  };
}

function releaseWaitingTrail<const O extends string>(o: O) {
  return {
    scope: "step" as const,
    absent: [{ kind: "step-taken" as const, case: o, from: "release-waiting", to: "released" }],
  };
}

function refusedTrail<const O extends string>(o: O) {
  return {
    scope: "step" as const,
    contains: [
      { kind: "step-taken" as const, case: o, from: "merge-requested", to: "stack-verifying" },
      { kind: "check-observed" as const, check: "github.merged", ok: false },
      { kind: "step-taken" as const, case: o, from: "stack-verifying", to: "merge-requested" },
    ],
    absent: [
      { kind: "step-taken" as const, case: o, from: "stack-verifying", to: "main-checking" },
      { kind: "step-taken" as const, case: o, from: "stack-verifying", to: "stack-ci-failed" },
    ],
  };
}

const REFUSED_DATA = { stackFinalHead: "", stackSquash: "", mergeMode: "ordinary" } as const;
const releaseData = (e: StackedBatchEntry) =>
  ({ head: e.head, mainTarget: e.squash, mergeMode: "stacked" }) as const;

function startBatchBuilder(input: {
  readonly id: string;
  readonly title: string;
  readonly cfg: AdmittedGuildConfig;
  readonly entries: readonly StackedBatchEntry[];
}) {
  const legacy = legacyPreStackSpec(input.cfg);
  const preMerge = input.entries.flatMap((e) =>
    preMergePrStubs(e.head, e.prNumber, PRE_MERGE_AUTHORITY, e.repo ?? REPO),
  );
  const postMerge = input.entries.flatMap((e) => e.postMergeNetwork);
  return storyScenario({
    id: scenarioId(input.id),
    title: input.title,
    stories: [storyId("story-17"), storyId("story-18")],
    origin: { kind: "plugin-config", config: input.cfg, spec: legacy },
  })
    .world({ clockStart: "2026-12-14T16:00:00Z", network: [...preMerge, ...postMerge] })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    });
}

function driveFirstThree(
  input: {
    readonly id: string;
    readonly title: string;
    readonly cfg: AdmittedGuildConfig;
    readonly entries: readonly StackedBatchEntry[];
  },
  e1: StackedBatchEntry,
  e2: StackedBatchEntry,
  e3: StackedBatchEntry,
) {
  return startBatchBuilder(input)
    .open("$o1", batchOpenData(e1.label))
    .bindSeat("$b1", { binding: "case", role: "builder", case: "$o1" })
    .answer({ case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      { case: "$o1", seat: "$b1", payload: batchBuiltPayload(e1) },
      { bind: { $r1: bindChildOn("$o1", "reading", "reviewer") } },
    )
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r1" })
    .answer({ case: "$r1", seat: "$rev1", payload: READY_BREAK })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
    .open("$o2", batchOpenData(e2.label))
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .answer({ case: "$o2", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o2", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      { case: "$o2", seat: "$b2", payload: batchBuiltPayload(e2) },
      { bind: { $r2: bindChildOn("$o2", "reading", "reviewer") } },
    )
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
    .answer({ case: "$r2", seat: "$rev2", payload: READY_BREAK })
    .answer({ case: "$o2", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer({ case: "$o2", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
    .open("$o3", batchOpenData(e3.label))
    .bindSeat("$b3", { binding: "case", role: "builder", case: "$o3" })
    .answer({ case: "$o3", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o3", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      { case: "$o3", seat: "$b3", payload: batchBuiltPayload(e3) },
      { bind: { $r3: bindChildOn("$o3", "reading", "reviewer") } },
    )
    .bindSeat("$rev3", { binding: "case", role: "reviewer", case: "$r3" })
    .answer({ case: "$r3", seat: "$rev3", payload: READY_BREAK })
    .answer({ case: "$o3", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer({ case: "$o3", seat: "$lead", payload: { _tag: "Merge", decisions: [] } });
}

export function buildStackedBatch3(input: {
  readonly id: string;
  readonly title: string;
  readonly cfg: AdmittedGuildConfig;
  readonly currentSpec: TelarSpecV1;
  readonly entries: readonly [StackedBatchEntry, StackedBatchEntry, StackedBatchEntry];
}): NamedScenarioFile["scenario"] {
  const [e1, e2, e3] = input.entries;
  return driveFirstThree(input, e1, e2, e3)
    .adopt(
      { spec: input.currentSpec },
      {
        expect: {
          states: { $o1: "merge-requested", $o2: "merge-requested", $o3: "merge-requested" },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD(e1.finalHead, e1.squash) },
      {
        expect: {
          states: { $o1: "release-waiting" },
          data: { $o1: releaseData(e1) },
          trail: releaseWaitingTrail("$o1"),
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: RECONCILE_PAYLOAD(e2.finalHead, e2.squash) },
      {
        expect: {
          states: { $o2: "release-waiting" },
          data: { $o2: releaseData(e2) },
          trail: releaseWaitingTrail("$o2"),
        },
      },
    )
    .answer(
      { case: "$o3", seat: "$lead", payload: RECONCILE_PAYLOAD(e3.finalHead, e3.squash) },
      {
        expect: {
          states: { $o3: "release-waiting" },
          data: { $o3: releaseData(e3) },
          trail: releaseWaitingTrail("$o3"),
        },
      },
    )
    .build();
}

function driveFirstFour(
  input: {
    readonly id: string;
    readonly title: string;
    readonly cfg: AdmittedGuildConfig;
    readonly entries: readonly StackedBatchEntry[];
  },
  e1: StackedBatchEntry,
  e2: StackedBatchEntry,
  e3: StackedBatchEntry,
  e4: StackedBatchEntry,
) {
  return driveFirstThree(input, e1, e2, e3)
    .open("$o4", batchOpenData(e4.label))
    .bindSeat("$b4", { binding: "case", role: "builder", case: "$o4" })
    .answer({ case: "$o4", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o4", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      { case: "$o4", seat: "$b4", payload: batchBuiltPayload(e4) },
      { bind: { $r4: bindChildOn("$o4", "reading", "reviewer") } },
    )
    .bindSeat("$rev4", { binding: "case", role: "reviewer", case: "$r4" })
    .answer({ case: "$r4", seat: "$rev4", payload: READY_BREAK })
    .answer({ case: "$o4", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer({ case: "$o4", seat: "$lead", payload: { _tag: "Merge", decisions: [] } });
}

export function buildStackedBatch4(input: {
  readonly id: string;
  readonly title: string;
  readonly cfg: AdmittedGuildConfig;
  readonly currentSpec: TelarSpecV1;
  readonly entries: readonly [
    StackedBatchEntry,
    StackedBatchEntry,
    StackedBatchEntry,
    StackedBatchEntry,
  ];
}): NamedScenarioFile["scenario"] {
  const [e1, e2, e3, e4] = input.entries;
  return driveFirstFour(input, e1, e2, e3, e4)
    .adopt(
      { spec: input.currentSpec },
      {
        expect: {
          states: {
            $o1: "merge-requested",
            $o2: "merge-requested",
            $o3: "merge-requested",
            $o4: "merge-requested",
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD(e1.finalHead, e1.squash) },
      {
        expect: {
          states: { $o1: "merge-requested" },
          data: { $o1: REFUSED_DATA },
          trail: refusedTrail("$o1"),
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: RECONCILE_PAYLOAD(e2.finalHead, e2.squash) },
      {
        expect: {
          states: { $o2: "merge-requested" },
          data: { $o2: REFUSED_DATA },
          trail: refusedTrail("$o2"),
        },
      },
    )
    .answer(
      { case: "$o3", seat: "$lead", payload: RECONCILE_PAYLOAD(e3.finalHead, e3.squash) },
      {
        expect: {
          states: { $o3: "merge-requested" },
          data: { $o3: REFUSED_DATA },
          trail: refusedTrail("$o3"),
        },
      },
    )
    .answer(
      { case: "$o4", seat: "$lead", payload: RECONCILE_PAYLOAD(e4.finalHead, e4.squash) },
      {
        expect: {
          states: { $o4: "merge-requested" },
          data: { $o4: REFUSED_DATA },
          trail: refusedTrail("$o4"),
        },
      },
    )
    .build();
}

export function buildStackedBatch5(input: {
  readonly id: string;
  readonly title: string;
  readonly cfg: AdmittedGuildConfig;
  readonly currentSpec: TelarSpecV1;
  readonly entries: readonly [
    StackedBatchEntry,
    StackedBatchEntry,
    StackedBatchEntry,
    StackedBatchEntry,
    StackedBatchEntry,
  ];
}): NamedScenarioFile["scenario"] {
  const [e1, e2, e3, e4, e5] = input.entries;
  return driveFirstFour(input, e1, e2, e3, e4)
    .open("$o5", batchOpenData(e5.label))
    .bindSeat("$b5", { binding: "case", role: "builder", case: "$o5" })
    .answer({ case: "$o5", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o5", seat: "$lead", payload: { _tag: "Go", decisions: [] } })
    .answer(
      { case: "$o5", seat: "$b5", payload: batchBuiltPayload(e5) },
      { bind: { $r5: bindChildOn("$o5", "reading", "reviewer") } },
    )
    .bindSeat("$rev5", { binding: "case", role: "reviewer", case: "$r5" })
    .answer({ case: "$r5", seat: "$rev5", payload: READY_BREAK })
    .answer({ case: "$o5", seat: "$lead", payload: { _tag: "Accept", decisions: [] } })
    .answer({ case: "$o5", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
    .adopt(
      { spec: input.currentSpec },
      {
        expect: {
          states: {
            $o1: "merge-requested",
            $o2: "merge-requested",
            $o3: "merge-requested",
            $o4: "merge-requested",
            $o5: "merge-requested",
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: RECONCILE_PAYLOAD(e1.finalHead, e1.squash) },
      {
        expect: {
          states: { $o1: "merge-requested" },
          data: { $o1: REFUSED_DATA },
          trail: refusedTrail("$o1"),
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: RECONCILE_PAYLOAD(e2.finalHead, e2.squash) },
      {
        expect: {
          states: { $o2: "merge-requested" },
          data: { $o2: REFUSED_DATA },
          trail: refusedTrail("$o2"),
        },
      },
    )
    .answer(
      { case: "$o3", seat: "$lead", payload: RECONCILE_PAYLOAD(e3.finalHead, e3.squash) },
      {
        expect: {
          states: { $o3: "merge-requested" },
          data: { $o3: REFUSED_DATA },
          trail: refusedTrail("$o3"),
        },
      },
    )
    .answer(
      { case: "$o4", seat: "$lead", payload: RECONCILE_PAYLOAD(e4.finalHead, e4.squash) },
      {
        expect: {
          states: { $o4: "merge-requested" },
          data: { $o4: REFUSED_DATA },
          trail: refusedTrail("$o4"),
        },
      },
    )
    .answer(
      { case: "$o5", seat: "$lead", payload: RECONCILE_PAYLOAD(e5.finalHead, e5.squash) },
      {
        expect: {
          states: { $o5: "merge-requested" },
          data: { $o5: REFUSED_DATA },
          trail: refusedTrail("$o5"),
        },
      },
    )
    .build();
}
