import type { StepExpect } from "telar/scenario";
import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
  type RepoCiConfig,
} from "../../config/index.ts";
import {
  READY_BREAK,
  bindChild,
  driveToBuilding,
  driveToMerging,
  outcomeFixture,
  prodSizeOk,
  type OutcomeSeats,
  type ReadingCases,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "an outcome counts as released only when a published release contains its
// merge commit", written from its doneWhen, invariants and outOfScope alone. After green CI on
// the merge commit the outcome waits in release-waiting. It reaches released only when the
// observed check release.published passes. A repo with no GitHub remote, or a GitHub repo that
// sets releases: false, never waits there, and an AlreadyMet result never reaches it. A merge
// that no published release contains stays waiting. Draft and prerelease releases do not count.
// Nothing in the fake GitHub or the config is read from the build. A result with no production
// lines, confirmed by result.prod-size at 0 lines, goes from main-checking straight to released;
// a zero claim the observed diff contradicts still waits (ADR 0127).

type At = "head" | "merge-commit";
const ci = (repo: string, head: string, at: At, ok: boolean, after = "") =>
  ({ kind: "check", check: "ci.green", args: { repo, head, after, at }, ok }) as const;
const merged = (repo: string, head: string) =>
  ({ kind: "check", check: "github.merged", args: { repo, head }, ok: true }) as const;
const released = (repo: string, head: string, attempt = "") =>
  ({ kind: "check", check: "release.published", args: { repo, head, attempt }, ok: true }) as const;
const seen = (project: string, head: string) =>
  ({ kind: "check", check: "production.seen", args: { project, head }, ok: true }) as const;
const awaitRelease = (repo: string, head: string, attempt = "") => ({
  check: "release.published",
  args: { repo, head, attempt },
});
const noCodeSize = (repo: string, head: string, ok: boolean) => prodSizeOk(repo, head, 0, ok);
const awaitNoCodeSize = (repo: string, head: string) => ({
  check: "result.prod-size",
  args: { repo, head, maxLines: 0, attempt: "" },
});
const step = (from: string, to: string) => ({ kind: "step-taken", case: "$o1", from, to }) as const;
const observedRelease = (repo: string, head: string, ok: boolean, attempt = "") =>
  ({
    kind: "check-observed",
    check: "release.published",
    args: { repo, head, attempt },
    ok,
  }) as const;
const NOT_RELEASED = {
  absent: [step("release-waiting", "released"), step("released", "closed")],
} as const;

const MERGE = { _tag: "Merge", decisions: [] } as const;
const END = { _tag: "EndAtReleased", decisions: [], reason: "Nothing to observe" } as const;
const CLOSE = { _tag: "Close", prune: "Removed legacy path" } as const;
const LEAD_ESCALATION = {
  _tag: "LeadEscalation",
  title: "Need a decision",
  doneWhen: "Chief of staff decides",
  area: "full",
  question: "The merge never reached a release. Which release should carry it?",
} as const;
const t = (m: number) => `2026-01-01T00:${String(m).padStart(2, "0")}:00Z`;

const cfg = outcomeFixture([
  { id: "alpha" },
  { id: "health-na", productionReady: false },
  { id: "measured", productionReady: false, measureCommand: ["just", "measure"] },
]);

/** Reading accepted, CI green on the reviewed head, merged: the outcome waits in main-checking. */
function toMainChecking(o: {
  readonly id: string;
  readonly title: string;
  readonly project: string;
  readonly head: string;
  readonly resultLines?: number;
}) {
  const repo = `${o.project}-svc`;
  return driveToMerging({ ...o, stories: ["story-17", "story-18"], config: cfg() })
    .worldEvent(ci(repo, o.head, "head", true))
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(merged(repo, o.head), { expect: { states: { $o1: "main-checking" } } });
}

/** Green CI on the merge commit is not enough: the outcome waits in release-waiting. */
function toReleaseWaiting(o: Parameters<typeof toMainChecking>[0]) {
  const repo = `${o.project}-svc`;
  return toMainChecking(o).worldEvent(ci(repo, o.head, "merge-commit", true), {
    expect: {
      states: { $o1: "release-waiting" },
      world: { awaitedChecks: [awaitRelease(repo, o.head)] },
      trail: {
        scope: "step",
        contains: [step("main-checking", "release-waiting")],
        absent: [step("main-checking", "released"), step("release-waiting", "released")],
      },
    },
  });
}

// ---- fake GitHub: the real observer reads the pulls, the releases and the compare calls ----

const HEAD = "abc1234";
const MERGE_SHA = "9".repeat(40);
const MERGED_AT = "2026-12-01T10:00:00Z";
const GH = { scheme: "https", authority: "api.github.com", method: "GET" } as const;
const stub = (path: string, body: unknown, status = 200) => ({ ...GH, path, status, body });

function fakeGithubConfig(releases?: false): AdmittedGuildConfig {
  const base = testConfigInput();
  const baseRepo = base.projects[0]?.repos[0];
  if (baseRepo === undefined) throw new Error("base config missing repo");
  return testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("core")] } : a,
    ),
    areas: [{ id: areaId("core") }],
    projects: [
      {
        id: projectId("api-proj"),
        area: areaId("core"),
        kinds: [kindId("service")],
        repos: [
          {
            ...baseRepo,
            id: repoId("api"),
            remote: "git@github.com:acme/api.git",
            ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
            productionCheck: { _tag: "NotProductionReady", reason: "fake github release scenario" },
            ...(releases === false ? { releases: false } : {}),
          },
        ],
        doneWhen: "api ships in a published release",
        productionReady: false,
      },
    ],
  });
}

function nonGithubConfig(): AdmittedGuildConfig {
  const base = testConfigInput();
  const baseRepo = base.projects[0]?.repos[0];
  if (baseRepo === undefined) throw new Error("base config missing repo");
  return testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("core")] } : a,
    ),
    areas: [{ id: areaId("core") }],
    projects: [
      {
        id: projectId("local-proj"),
        area: areaId("core"),
        kinds: [kindId("service")],
        repos: [
          {
            ...baseRepo,
            id: repoId("local-svc"),
            remote: "/local/path/local-svc",
            ci: { _tag: "NotApplicable", reason: "non-GitHub repo" },
            productionCheck: { _tag: "NotProductionReady", reason: "non-GitHub repo scenario" },
          },
        ],
        doneWhen: "non-GitHub repo ships on lead merge",
        productionReady: false,
      },
    ],
  });
}

/** A GitHub repo and a non-GitHub repo in one installation, neither with a health measure. */
function mixedConfig(): AdmittedGuildConfig {
  const base = testConfigInput();
  const baseRepo = base.projects[0]?.repos[0];
  if (baseRepo === undefined) throw new Error("base config missing repo");
  const project = (id: string, repo: string, remote: string, repoCi: RepoCiConfig) => ({
    id: projectId(id),
    area: areaId("core"),
    kinds: [kindId("service")],
    repos: [
      {
        ...baseRepo,
        id: repoId(repo),
        remote,
        ci: repoCi,
        productionCheck: { _tag: "NotProductionReady", reason: "mixed repo scenario" } as const,
      },
    ] as const,
    doneWhen: "ships without a health measure",
    productionReady: false,
  });
  return testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: [areaId("core")] } : a,
    ),
    areas: [{ id: areaId("core") }],
    projects: [
      project("gh-proj", "gh-svc", "git@github.com:acme/gh-svc.git", {
        _tag: "Checks",
        requiredChecks: ["build"],
      }),
      project("local-proj", "local-svc", "/local/path/local-svc", {
        _tag: "NotApplicable",
        reason: "non-GitHub repo",
      }),
    ],
  });
}

const greenChecks = (sha: string) => [
  stub(`/repos/acme/api/commits/${sha}/check-runs`, {
    check_runs: [
      { name: "build", status: "completed", conclusion: "success" },
      { name: "test", status: "completed", conclusion: "success" },
    ],
  }),
  stub(`/repos/acme/api/commits/${sha}/status`, { statuses: [] }),
];
const openPull = {
  number: 1,
  state: "open",
  head: { sha: HEAD },
  base: { ref: "main" },
  html_url: "https://github.com/acme/api/pull/1",
  merged_at: null,
  merge_commit_sha: null,
};
const mergedPull = {
  ...openPull,
  state: "closed",
  merged_at: MERGED_AT,
  merge_commit_sha: MERGE_SHA,
};
const pullsStubs = (pulls: readonly unknown[]) => [
  stub(`/repos/acme/api/commits/${HEAD}/pulls?per_page=100&page=1`, pulls),
  stub(`/repos/acme/api/commits/${HEAD}/pulls`, pulls),
  stub(`/repos/acme/api/pulls/1/files?per_page=100&page=1`, [
    { filename: "src/app.ts", additions: 120, deletions: 60, changes: 180 },
  ]),
  stub(`/repos/acme/api/contents/.gitattributes?ref=${HEAD}`, { message: "Not Found" }, 404),
];
const release = (
  tag: string,
  publishedAt: string,
  flags: Readonly<Record<string, boolean>> = {},
) => ({
  tag_name: tag,
  name: tag,
  draft: false,
  prerelease: false,
  published_at: publishedAt,
  html_url: `https://github.com/acme/api/releases/tag/${tag}`,
  ...flags,
});
const releasesStubs = (list: readonly unknown[]) => {
  const latest = list.find(
    (item) =>
      typeof item === "object" &&
      item !== null &&
      Reflect.get(item, "draft") !== true &&
      Reflect.get(item, "prerelease") !== true,
  );
  return [
    latest !== undefined
      ? stub(`/repos/acme/api/releases/latest`, latest)
      : stub(`/repos/acme/api/releases/latest`, { message: "Not Found" }, 404),
    stub(`/repos/acme/api/releases?per_page=100&page=1`, list),
    stub(`/repos/acme/api/releases?per_page=100&page=2`, []),
    stub(`/repos/acme/api/releases`, list),
  ];
};
const compareStub = (tag: string, status: "ahead" | "behind" | "diverged" | "identical") =>
  stub(`/repos/acme/api/compare/${MERGE_SHA}...${tag}`, {
    status,
    ahead_by: status === "ahead" ? 3 : 0,
    behind_by: status === "behind" ? 3 : 0,
  });

const WAITS = {
  states: { $o1: "release-waiting" },
  world: { awaitedChecks: [awaitRelease("api", HEAD)] },
  trail: {
    scope: "all",
    contains: [step("main-checking", "release-waiting")],
    absent: [
      step("release-waiting", "released"),
      step("main-checking", "released"),
      observedRelease("api", HEAD, true),
    ],
  },
} as const;

type Stub = ReturnType<typeof stub>;

function mergeThroughFakeGithub(
  o: { id: string; title: string; config: AdmittedGuildConfig },
  network: readonly Stub[],
  expect: StepExpect<ReadingCases, OutcomeSeats>,
) {
  return driveToMerging({
    id: o.id,
    title: o.title,
    stories: ["story-17", "story-18"],
    config: o.config,
    project: "api-proj",
    repo: "api",
    head: HEAD,
  })
    .world({ network })
    .answer({ case: "$o1", seat: "$lead", payload: MERGE }, { expect });
}

const CI_AND_MERGE = (extra: readonly Stub[]) => [
  ...greenChecks(HEAD),
  ...greenChecks(MERGE_SHA),
  ...pullsStubs([mergedPull]),
  ...extra,
];

export function buildOutcomeReleasePublishedProofScenarios(): readonly NamedScenarioFile[] {
  // ---------------------------------------------------------------- protocol (world events)
  const waitsAfterGreen = toReleaseWaiting({
    id: "guild/story-17-release-waiting-green-main-is-not-released",
    title:
      "Story 17: green CI on the merge commit moves the outcome to release-waiting, not released, and it stays there until release.published is observed",
    project: "health-na",
    head: "head-wait",
  })
    .worldEvent(seen("health-na", "head-wait"), {
      expect: { states: { $o1: "release-waiting" }, trail: { scope: "step", ...NOT_RELEASED } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: CLOSE },
      { expect: { result: { ok: false }, states: { $o1: "release-waiting" } } },
    )
    .build();

  const releaseCloses = toReleaseWaiting({
    id: "guild/story-17-release-published-releases-and-auto-closes",
    title:
      "Story 17: release.published observed in release-waiting releases the outcome, and with nothing to observe it closes with no agent turn",
    project: "health-na",
    head: "head-rel",
  })
    .worldEvent(released("health-na-svc", "head-rel"), {
      expect: {
        states: { $o1: "closed" },
        world: { awaitedChecks: [] },
        trail: {
          scope: "step",
          contains: [step("release-waiting", "released"), step("released", "closed")],
        },
      },
    })
    .build();

  const releaseThenSeen = toReleaseWaiting({
    id: "guild/story-17-release-published-then-seen-checking",
    title:
      "Story 17: a production-ready outcome moves from release-waiting to seen-checking only after release.published",
    project: "alpha",
    head: "head-seen",
  })
    .worldEvent(released("alpha-svc", "head-seen"), {
      expect: {
        states: { $o1: "seen-checking" },
        trail: { scope: "step", contains: [step("release-waiting", "released")] },
      },
    })
    .build();

  const endOnlyAfterRelease = toReleaseWaiting({
    id: "guild/story-17-release-waiting-refuses-end-at-released",
    title:
      "Story 17: a measured repo refuses EndAtReleased while it waits in release-waiting, and accepts it once release.published released the outcome",
    project: "measured",
    head: "head-measured",
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: END },
      { expect: { result: { ok: false }, states: { $o1: "release-waiting" } } },
    )
    .worldEvent(released("measured-svc", "head-measured"), {
      expect: { states: { $o1: "released" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: END },
      { expect: { states: { $o1: "closing" } } },
    )
    .build();

  const leadMayEscalate = toReleaseWaiting({
    id: "guild/story-17-release-waiting-owes-lead-nothing-and-allows-escalation",
    title:
      "Story 17: an outcome in release-waiting owes the lead nothing, and the lead's LeadEscalation is still payable from it",
    project: "alpha",
    head: "head-esc",
  })
    .worldEvent(seen("alpha", "head-esc"), { expect: { seatDebts: { $lead: [] } } })
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        bind: { $esc: bindChild("escalation") },
        expect: { states: { $o1: "release-waiting", $esc: "talking" } },
      },
    )
    .build();

  // Red CI never reaches release-waiting. A RetryCi that turns green does.
  const redNeverWaitsForRelease = toMainChecking({
    id: "guild/story-17-main-failed-never-reaches-release-waiting",
    title:
      "Story 17: red CI on the merge commit gives main-failed, and a green RetryCi then waits in release-waiting, never straight in released",
    project: "alpha",
    head: "head-red",
  })
    .worldEvent(ci("alpha-svc", "head-red", "merge-commit", false), {
      expect: {
        states: { $o1: "main-failed" },
        trail: { scope: "step", absent: [step("main-checking", "release-waiting")] },
      },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: t(5) } },
      { expect: { states: { $o1: "main-checking" } } },
    )
    .worldEvent(ci("alpha-svc", "head-red", "merge-commit", true, t(5)), {
      expect: {
        states: { $o1: "release-waiting" },
        trail: {
          scope: "step",
          contains: [step("main-checking", "release-waiting")],
          absent: [step("main-checking", "released")],
        },
      },
    })
    .build();

  // ------------------------------------------------- fake GitHub (the real release observer)
  const publishedContains = mergeThroughFakeGithub(
    {
      id: "guild/story-17-release-published-fake-github-contains-merge",
      title:
        "Story 17: a published release whose tag is ahead of the merge commit releases the outcome, and a draft or a prerelease before it is ignored",
      config: fakeGithubConfig(),
    },
    CI_AND_MERGE([
      ...releasesStubs([
        release("v2.0.0-rc.1", "2026-12-04T10:00:00Z", { prerelease: true }),
        release("v1.9.0", "2026-12-03T10:00:00Z", { draft: true }),
        release("v1.1.0", "2026-12-02T10:00:00Z"),
      ]),
      compareStub("v2.0.0-rc.1", "behind"),
      compareStub("v1.9.0", "behind"),
      compareStub("v1.1.0", "ahead"),
    ]),
    {
      states: { $o1: "closed" },
      trail: {
        scope: "all",
        contains: [
          step("main-checking", "release-waiting"),
          step("release-waiting", "released"),
          observedRelease("api", HEAD, true),
        ],
      },
    },
  ).build();

  const draftAndPrereleaseDoNotCount = mergeThroughFakeGithub(
    {
      id: "guild/story-17-release-published-fake-github-draft-and-prerelease-ignored",
      title:
        "Story 17: a draft and a prerelease that contain the merge commit do not release the outcome, which stays in release-waiting",
      config: fakeGithubConfig(),
    },
    CI_AND_MERGE([
      ...releasesStubs([
        release("v2.0.0-rc.1", "2026-12-04T10:00:00Z", { prerelease: true }),
        release("v1.9.0", "2026-12-03T10:00:00Z", { draft: true }),
      ]),
      compareStub("v2.0.0-rc.1", "ahead"),
      compareStub("v1.9.0", "identical"),
    ]),
    WAITS,
  ).build();

  const olderReleaseDoesNotContain = mergeThroughFakeGithub(
    {
      id: "guild/story-17-release-published-fake-github-merge-never-released",
      title:
        "Story 17: published releases that are behind or diverged from the merge commit leave the outcome waiting in release-waiting with no released step",
      config: fakeGithubConfig(),
    },
    CI_AND_MERGE([
      ...releasesStubs([
        release("v1.2.0", "2026-12-03T10:00:00Z"),
        release("v1.1.0", "2026-12-02T10:00:00Z"),
        release("v1.0.0", "2026-11-20T10:00:00Z"),
      ]),
      compareStub("v1.2.0", "diverged"),
      compareStub("v1.1.0", "behind"),
      compareStub("v1.0.0", "behind"),
    ]),
    WAITS,
  ).build();

  const noReleaseAtAll = mergeThroughFakeGithub(
    {
      id: "guild/story-17-release-published-fake-github-no-release",
      title:
        "Story 17: a repo with no release at all leaves a green merged outcome waiting in release-waiting",
      config: fakeGithubConfig(),
    },
    CI_AND_MERGE(releasesStubs([])),
    WAITS,
  ).build();

  const releasesOptOut = mergeThroughFakeGithub(
    {
      id: "guild/story-17-release-published-releases-false-skips-the-gate",
      title:
        "Story 17: a GitHub repo that sets releases: false reaches released and closes on green CI with no release.published check",
      config: fakeGithubConfig(false),
    },
    CI_AND_MERGE([]),
    {
      states: { $o1: "closed" },
      trail: {
        scope: "all",
        contains: [step("release-waiting", "released")],
        absent: [{ kind: "check-observed", check: "release.published" }],
      },
    },
  ).build();

  // A repo with no GitHub remote has no releases to observe: it never waits in release-waiting.
  const nonGithub = driveToMerging({
    id: "guild/story-17-release-published-non-github-repo-skips-the-gate",
    title:
      "Story 17: a repo with no GitHub remote reaches released and closes on lead Merge with no release.published check",
    stories: ["story-17", "story-18"],
    config: nonGithubConfig(),
    project: "local-proj",
    repo: "local-svc",
    head: HEAD,
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      {
        expect: {
          states: { $o1: "closed" },
          trail: {
            scope: "all",
            contains: [step("release-waiting", "released")],
            absent: [{ kind: "check-observed", check: "release.published" }],
          },
        },
      },
    )
    .build();

  // An AlreadyMet result has no merge commit of its own, so no release can contain it.
  const alreadyMet = driveToBuilding({
    id: "guild/story-17-release-published-already-met-skips-the-gate",
    title:
      "Story 17: an AlreadyMet result goes from accepted to released with no release-waiting and no release.published check",
    stories: ["story-12", "story-17"],
    config: cfg(),
    project: "health-na",
  })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "AlreadyMet",
          repo: "health-na-svc",
          head: "head-main",
          metBy: { kind: "commit", id: "head-main", title: "Order already met on main" },
        },
      },
      {
        bind: { $m_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .bindSeat("$rev_m", { binding: "case", role: "reviewer", case: "$m_rev" })
    .answer({ case: "$m_rev", seat: "$rev_m", payload: READY_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      {
        expect: {
          states: { $o1: "closed" },
          world: { awaitedChecks: [] },
          trail: {
            scope: "all",
            contains: [step("accepted", "released")],
            absent: [
              step("accepted", "release-waiting"),
              step("main-checking", "release-waiting"),
              { kind: "check-observed", check: "release.published" },
            ],
          },
        },
      },
    )
    .build();

  // --- outside-service gate escapes and bounded retry (ADR 0113) ---------------------------------
  const releaseWaitingStop = toReleaseWaiting({
    id: "guild/story-17-release-waiting-optional-stop",
    title:
      "Story 17: an outcome waiting in release-waiting accepts optional Stop from the lead and escalates",
    project: "alpha",
    head: "head-rel-stop",
  })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Stop", question: "Release pipeline retired before tagging" },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "release-waiting" } },
        },
      },
    )
    .build();

  const releaseRetryRecovers = toReleaseWaiting({
    id: "guild/story-17-release-blocked-retry-recovers",
    title:
      "Story 17: after release.published fails into release-blocked, RetryRelease bumps releaseAttempt and re-enters release-waiting for a fresh check instead of re-firing the stale refusal",
    project: "health-na",
    head: "head-rel-retry",
  })
    .worldEvent(
      {
        kind: "check",
        check: "release.published",
        args: { repo: "health-na-svc", head: "head-rel-retry", attempt: "" },
        ok: false,
      },
      {
        expect: {
          states: { $o1: "release-blocked" },
          trail: {
            scope: "step",
            contains: [step("release-waiting", "release-blocked")],
            absent: [step("release-waiting", "released")],
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      {
        expect: {
          states: { $o1: "release-waiting" },
          trail: {
            scope: "step",
            contains: [step("release-blocked", "release-waiting")],
            absent: [
              step("release-waiting", "release-blocked"),
              step("release-waiting", "released"),
            ],
          },
        },
      },
    )
    .build();

  const releaseRetryBoundEscalates = mergeThroughFakeGithub(
    {
      id: "guild/story-17-release-blocked-retry-bound-loop-escalation",
      title:
        "Story 17: exhausting release-retries (max 3) on a refusing GitHub opens LoopEscalation from release-blocked",
      config: fakeGithubConfig(),
    },
    CI_AND_MERGE([
      stub(`/repos/acme/api/releases/latest`, { message: "API rate limit exceeded" }, 403),
    ]),
    { states: { $o1: "release-blocked" } },
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      { expect: { states: { $o1: "release-blocked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      { expect: { states: { $o1: "release-blocked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      { expect: { states: { $o1: "release-blocked" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryRelease", decisions: [] } },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "release-blocked" },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Release retries exhausted on GitHub 403" },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "release-blocked" } },
        },
      },
    )
    .build();

  // ------------------------------------------- a result with no production lines (ADR 0127)
  const noCodeCloses = toMainChecking({
    id: "guild/story-17-no-code-outcome-closes-without-a-release",
    title:
      "Story 17: an outcome whose result has no production lines moves from main-checking to released on green merge-commit CI once result.prod-size confirms 0 lines, and closes with no release",
    project: "health-na",
    head: "head-docs",
    resultLines: 0,
  })
    .worldEvent(ci("health-na-svc", "head-docs", "merge-commit", true), {
      expect: {
        states: { $o1: "main-checking" },
        world: { awaitedChecks: [awaitNoCodeSize("health-na-svc", "head-docs")] },
      },
    })
    .worldEvent(noCodeSize("health-na-svc", "head-docs", true), {
      expect: {
        states: { $o1: "closed" },
        world: { awaitedChecks: [] },
        trail: {
          scope: "all",
          contains: [step("main-checking", "released"), step("released", "closed")],
          absent: [
            step("main-checking", "release-waiting"),
            step("release-waiting", "released"),
            { kind: "check-observed", check: "release.published" },
          ],
        },
      },
    })
    .build();

  const codeWaits = toMainChecking({
    id: "guild/story-17-code-outcome-still-waits-for-its-release",
    title:
      "Story 17: an outcome whose result has production lines moves from main-checking to release-waiting on green merge-commit CI with no 0-line size observation, and reaches released only after release.published",
    project: "health-na",
    head: "head-code",
  })
    .worldEvent(ci("health-na-svc", "head-code", "merge-commit", true), {
      expect: {
        states: { $o1: "release-waiting" },
        world: { awaitedChecks: [awaitRelease("health-na-svc", "head-code")] },
        trail: {
          scope: "all",
          absent: [
            step("main-checking", "released"),
            { kind: "check-observed", ...awaitNoCodeSize("health-na-svc", "head-code") },
          ],
        },
      },
    })
    .worldEvent(released("health-na-svc", "head-code"), {
      expect: {
        states: { $o1: "closed" },
        trail: { scope: "step", contains: [step("release-waiting", "released")] },
      },
    })
    .build();

  const contradictedZeroWaits = toMainChecking({
    id: "guild/story-17-contradicted-no-code-claim-waits-for-its-release",
    title:
      "Story 17: a result that records 0 production lines but fails result.prod-size at 0 lines moves from main-checking to release-waiting",
    project: "health-na",
    head: "head-claim",
    resultLines: 0,
  })
    .worldEvent(ci("health-na-svc", "head-claim", "merge-commit", true), {
      expect: { states: { $o1: "main-checking" } },
    })
    .worldEvent(noCodeSize("health-na-svc", "head-claim", false), {
      expect: {
        states: { $o1: "release-waiting" },
        world: { awaitedChecks: [awaitRelease("health-na-svc", "head-claim")] },
        trail: { scope: "step", absent: [step("main-checking", "released")] },
      },
    })
    .build();

  // A GitHub repo observes the zero claim; a non-GitHub repo has no pull request to observe.
  const mixedGithubNoCode = driveToMerging({
    id: "guild/story-17-mixed-repos-github-no-code-observes-its-size",
    title:
      "Story 17: beside a non-GitHub repo, a GitHub repo's zero-line result reaches released only once result.prod-size confirms 0 lines",
    stories: ["story-17", "story-18"],
    config: mixedConfig(),
    project: "gh-proj",
    repo: "gh-svc",
    head: "head-gh",
    resultLines: 0,
  })
    .worldEvent(ci("gh-svc", "head-gh", "head", true))
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(merged("gh-svc", "head-gh"), { expect: { states: { $o1: "main-checking" } } })
    .worldEvent(ci("gh-svc", "head-gh", "merge-commit", true), {
      expect: {
        states: { $o1: "main-checking" },
        world: { awaitedChecks: [awaitNoCodeSize("gh-svc", "head-gh")] },
      },
    })
    .worldEvent(noCodeSize("gh-svc", "head-gh", true), {
      expect: {
        states: { $o1: "closed" },
        trail: {
          scope: "all",
          contains: [
            step("main-checking", "released"),
            { kind: "check-observed", ...awaitNoCodeSize("gh-svc", "head-gh") },
          ],
          absent: [step("main-checking", "release-waiting")],
        },
      },
    })
    .build();

  const mixedLocalNoCode = driveToMerging({
    id: "guild/story-17-mixed-repos-non-github-no-code-skips-the-size-observation",
    title:
      "Story 17: beside a GitHub repo, a non-GitHub repo's zero-line result goes from main-checking to released and closes with no size observation",
    stories: ["story-17", "story-18"],
    config: mixedConfig(),
    project: "local-proj",
    repo: "local-svc",
    head: "head-local",
    resultLines: 0,
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      {
        expect: {
          states: { $o1: "closed" },
          trail: {
            scope: "all",
            contains: [step("main-checking", "released"), step("released", "closed")],
            absent: [
              step("main-checking", "release-waiting"),
              { kind: "check-observed", check: "result.prod-size" },
            ],
          },
        },
      },
    )
    .build();

  return [
    {
      fileName: "720-story-17-release-waiting-green-main-is-not-released.scenario.json",
      scenario: waitsAfterGreen,
    },
    {
      fileName: "721-story-17-release-published-releases-and-auto-closes.scenario.json",
      scenario: releaseCloses,
    },
    {
      fileName: "722-story-17-release-published-then-seen-checking.scenario.json",
      scenario: releaseThenSeen,
    },
    {
      fileName: "723-story-17-release-waiting-refuses-end-at-released.scenario.json",
      scenario: endOnlyAfterRelease,
    },
    {
      fileName: "724-story-17-release-waiting-owes-lead-nothing.scenario.json",
      scenario: leadMayEscalate,
    },
    {
      fileName: "725-story-17-main-failed-never-reaches-release-waiting.scenario.json",
      scenario: redNeverWaitsForRelease,
    },
    {
      fileName: "726-story-17-release-published-fake-github-contains-merge.scenario.json",
      scenario: publishedContains,
    },
    {
      fileName: "727-story-17-release-published-fake-github-draft-prerelease-ignored.scenario.json",
      scenario: draftAndPrereleaseDoNotCount,
    },
    {
      fileName: "728-story-17-release-published-fake-github-merge-never-released.scenario.json",
      scenario: olderReleaseDoesNotContain,
    },
    {
      fileName: "729-story-17-release-published-fake-github-no-release.scenario.json",
      scenario: noReleaseAtAll,
    },
    {
      fileName: "730-story-17-release-published-releases-false-skips-the-gate.scenario.json",
      scenario: releasesOptOut,
    },
    {
      fileName: "731-story-17-release-published-non-github-repo-skips-the-gate.scenario.json",
      scenario: nonGithub,
    },
    {
      fileName: "732-story-17-release-published-already-met-skips-the-gate.scenario.json",
      scenario: alreadyMet,
    },
    {
      fileName: "742-story-17-release-waiting-optional-stop.scenario.json",
      scenario: releaseWaitingStop,
    },
    {
      fileName: "743-story-17-release-blocked-retry-recovers.scenario.json",
      scenario: releaseRetryRecovers,
    },
    {
      fileName: "744-story-17-release-blocked-retry-bound-escalates.scenario.json",
      scenario: releaseRetryBoundEscalates,
    },
    {
      fileName: "752-story-17-no-code-outcome-closes-without-a-release.scenario.json",
      scenario: noCodeCloses,
    },
    {
      fileName: "753-story-17-code-outcome-still-waits-for-its-release.scenario.json",
      scenario: codeWaits,
    },
    {
      fileName: "754-story-17-contradicted-no-code-claim-waits-for-its-release.scenario.json",
      scenario: contradictedZeroWaits,
    },
    {
      fileName: "755-story-17-mixed-repos-github-no-code-observes-its-size.scenario.json",
      scenario: mixedGithubNoCode,
    },
    {
      fileName:
        "756-story-17-mixed-repos-non-github-no-code-skips-the-size-observation.scenario.json",
      scenario: mixedLocalNoCode,
    },
  ];
}
