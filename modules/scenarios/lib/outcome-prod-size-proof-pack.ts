import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
} from "../../config/index.ts";
import {
  FINDING,
  REOPEN_BREAK,
  SMALL_DESIGN,
  bindChild,
  buildResult,
  cheapSeat,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "Size is checked on the real production diff before reading, and estimates
// cite a merged PR of the same kind", written from its doneWhen, invariants and outOfScope alone.
// A fake GitHub answers with the real pull-request file lists of the 2026-12-09 PRs; a built
// result whose observed production lines pass the approved size opens its reading, and one over
// it is refused (size-refused) before any reading opens, whatever the builder reported.

type Rec = Readonly<Record<string, unknown>>;

const STORY = "story-16";
const PROJECT = "alpha";
const REPO = "alpha-svc";
const SLUG = "team/alpha-svc";

const SIZE_REF = {
  pr: { kind: "pull-request", id: "488", title: "Merged PR 488 of the same kind" },
  prodLines: 112,
  sameKind: "Same kind of change: one observer and one protocol step",
} as const;
const design = (extra: Rec = {}): Rec => ({
  _tag: "Design",
  ...SMALL_DESIGN,
  sizeReference: SIZE_REF,
  ...extra,
});
const withoutKey = (rec: Rec, key: string): Rec =>
  Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

// ---- fake GitHub ------------------------------------------------------------------------------

interface PrFile {
  readonly filename: string;
  readonly lines: number;
}
const file = (filename: string, lines: number): PrFile => ({ filename, lines });
const fileJson = ({ filename, lines }: PrFile) => {
  const additions = Math.ceil(lines * 0.7);
  const deletions = lines - additions;
  return {
    sha: "f".repeat(40),
    filename,
    status: "modified",
    additions,
    deletions,
    changes: lines,
  };
};
// ASCII-only base64 (the scenario runtime has no Buffer).
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i += 3) {
    const a = text.charCodeAt(i);
    const b = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
    const c = i + 2 < text.length ? text.charCodeAt(i + 2) : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63);
    out += i + 1 < text.length ? B64.charAt((n >> 6) & 63) : "=";
    out += i + 2 < text.length ? B64.charAt(n & 63) : "=";
  }
  return out;
}
const stub = (path: string, body: unknown, status = 200) =>
  ({ scheme: "https", authority: "api.github.com", method: "GET", path, status, body }) as const;

function prStubs(
  slug: string,
  head: string,
  number: number,
  files: readonly PrFile[],
  gitattributes?: string,
) {
  const base = `/repos/${slug}`;
  const pull = {
    number,
    state: "open",
    head: { sha: head },
    base: { ref: "main" },
    html_url: `https://github.com/${slug}/pull/${number}`,
    merged_at: null,
    merge_commit_sha: null,
  };
  const list = files.map(fileJson);
  const attrs =
    gitattributes === undefined
      ? stub(`${base}/contents/.gitattributes?ref=${head}`, { message: "Not Found" }, 404)
      : stub(`${base}/contents/.gitattributes?ref=${head}`, {
          type: "file",
          encoding: "base64",
          path: ".gitattributes",
          content: base64(gitattributes),
        });
  return [
    stub(`${base}/commits/${head}/pulls?per_page=100&page=1`, [pull]),
    stub(`${base}/commits/${head}/pulls`, [pull]),
    stub(`${base}/pulls/${number}/files?per_page=100&page=1`, list),
    stub(`${base}/pulls/${number}/files?per_page=100&page=2`, []),
    stub(`${base}/pulls/${number}/files`, list),
    attrs,
  ];
}

// A pull request's real shape: production files plus files that never count.
const noise = (extra = 0): readonly PrFile[] => [
  file("modules/protocols/tests/sizing.test.ts", 1500 + extra),
  file("docs/learn/work-and-roles.md", 700),
  file("pnpm-lock.yaml", 900),
  file("modules/scenarios/lib/sizing-pack.ts", 1200),
  file("modules/scenarios/sizing.scenario.json", 800),
];
const PR_479 = [
  file("modules/protocols/lib/a.ts", 2400),
  file("modules/world/b.ts", 1291),
  ...noise(),
];
const PR_483 = [
  file("modules/protocols/lib/a.ts", 3000),
  file("modules/world/b.ts", 539),
  ...noise(300),
];
const PR_484 = [
  file("modules/protocols/lib/a.ts", 2000),
  file("modules/world/b.ts", 1684),
  file("go.sum", 2000),
  file("README.md", 400),
];
const PR_491 = [
  file("modules/protocols/lib/a.ts", 1500),
  file("modules/world/b.ts", 1500),
  file("modules/config/c.ts", 1162),
  ...noise(),
];
const PR_488 = [
  file("modules/world/b.ts", 112),
  file("modules/world/b.spec.ts", 900),
  file("docs/adr/0100-size.md", 400),
  file("CHANGELOG.md", 300),
];
const prod = (a: number, b: number): readonly PrFile[] => [
  file("modules/world/a.ts", a),
  file("modules/world/b.ts", b),
];

// ---- scenario scaffolding ---------------------------------------------------------------------

const cfg = outcomeConfig([{ id: PROJECT }, { id: "tight", overrides: { maxReopenRounds: 1 } }]);

function localConfig() {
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

function start(
  id: string,
  title: string,
  o: {
    project?: string;
    config?: ReturnType<typeof outcomeConfig>;
    network?: ReturnType<typeof prStubs>;
  } = {},
) {
  const project = o.project ?? PROJECT;
  const base = storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId(STORY)],
    origin: { kind: "compiled-from-config", config: o.config ?? cfg },
  }).world({ clockStart: "2026-01-01T00:00:00Z" });
  const withNet = o.network === undefined ? base : base.world({ network: o.network });
  return withNet
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: project,
        data: {
          project,
          title,
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: project,
    });
}

function toBuilding(
  id: string,
  title: string,
  o: Parameters<typeof start>[2] & { design?: Rec } = {},
) {
  return start(id, title, o)
    .answer(
      { case: "$o1", seat: "$architect", payload: o.design ?? design() },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    );
}

const NO_READING = {
  scope: "all",
  counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 0 }],
} as const;
const observed = (ok: boolean) =>
  ({
    scope: "all",
    contains: [{ kind: "check-observed", check: "result.prod-size", ok }],
  }) as const;

/** Replay: a Built result whose observed production lines are over the bound is refused before reading. */
function refusedRoot(
  id: string,
  title: string,
  number: number,
  files: readonly PrFile[],
  reported: number,
) {
  const head = `head-${number}`;
  return toBuilding(id, title, { network: prStubs(SLUG, head, number, files) })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(REPO, head, reported, reported * 2) },
      { expect: { states: { $o1: "size-refused" }, trail: { ...NO_READING, ...observed(false) } } },
    )
    .build();
}

/** A Built result whose observed production lines are within the bound opens its reading. */
function fitsRoot(
  id: string,
  title: string,
  number: number,
  files: readonly PrFile[],
  reported: number,
  gitattributes?: string,
) {
  const head = `head-${number}`;
  return toBuilding(id, title, { network: prStubs(SLUG, head, number, files, gitattributes) })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(REPO, head, reported, reported * 2) },
      {
        bind: { $r_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" }, trail: observed(true) },
      },
    )
    .build();
}

const REFUSED = { _tag: "SplitPart" } as const;

export function buildOutcomeProdSizeProofScenarios(): readonly NamedScenarioFile[] {
  // --- the five 2026-12-09 PRs, replayed -------------------------------------------------------
  // The builder reports 112 production lines on #479: the observed diff, not the report, decides.
  const r479 = refusedRoot(
    "guild/c-000961-replay-479-refused-before-reading",
    "PR 479 (3,691 production lines, reported as 112) is refused before any reading opens",
    479,
    PR_479,
    112,
  );
  const r483 = refusedRoot(
    "guild/c-000961-replay-483-refused-before-reading",
    "PR 483 (3,539 production lines) is refused before any reading opens",
    483,
    PR_483,
    3539,
  );
  const r484 = refusedRoot(
    "guild/c-000961-replay-484-refused-before-reading",
    "PR 484 (3,684 production lines) is refused before any reading opens",
    484,
    PR_484,
    3684,
  );
  const r488 = fitsRoot(
    "guild/c-000961-replay-488-passes-into-reading",
    "PR 488 (112 production lines in a 1,712-line diff) passes into reading",
    488,
    PR_488,
    112,
  );

  // PR 491 is a split part: the size bound holds for a part too, and the root recovers by SplitPart.
  const part491 = toBuilding(
    "guild/c-000961-replay-491-part-refused-before-reading",
    "A root refused for size splits into parts, and PR 491 (4,162 production lines) as a part is refused too",
    {
      network: [
        ...prStubs(SLUG, "head-big", 460, prod(900, 801)),
        ...prStubs(SLUG, "head-491", 491, PR_491),
      ],
    },
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(REPO, "head-big", 1701, 3402) },
      { expect: { states: { $o1: "size-refused" }, trail: NO_READING } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          ...REFUSED,
          decisions: [],
          title: "Part one",
          doneWhen: "Part one closed",
          after: [],
        },
      },
      {
        bind: { $p1: bindChild("outcome") },
        expect: { states: { $o1: "parts-open", $p1: "designing" } },
      },
    )
    .bindSeat("$p1_builder", { binding: "case", role: "builder", case: "$p1" })
    .answer(
      { case: "$p1", seat: "$architect", payload: design() },
      { expect: { states: { $p1: "shaped" } } },
    )
    .answer(
      { case: "$p1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $p1: "building" } } },
    )
    .answer(
      { case: "$p1", seat: "$p1_builder", payload: buildResult(REPO, "head-491", 4162, 8324) },
      { expect: { states: { $p1: "size-refused" }, trail: NO_READING } },
    )
    .build();

  // --- the bound and what counts ----------------------------------------------------------------
  const exactly1000 = fitsRoot(
    "guild/c-000961-bound-1000-production-lines-passes",
    "Exactly 1,000 observed production lines pass into reading",
    700,
    prod(600, 400),
    1000,
  );
  const over1000 = refusedRoot(
    "guild/c-000961-bound-1001-production-lines-refused",
    "1,001 observed production lines are refused before reading",
    701,
    prod(601, 400),
    1001,
  );
  const generated = fitsRoot(
    "guild/c-000961-linguist-generated-does-not-count",
    "A 1,500-line file marked linguist-generated in .gitattributes does not count as production",
    702,
    [file("modules/world/b.ts", 200), file("packages/api/schema.gen.ts", 1500)],
    200,
    "*.gen.ts linguist-generated=true\n",
  );
  const ungenerated = refusedRoot(
    "guild/c-000961-unmarked-large-file-counts",
    "The same 1,500-line file without a linguist-generated mark counts and the PR is refused",
    703,
    [file("modules/world/b.ts", 200), file("packages/api/schema.gen.ts", 1500)],
    200,
  );

  // --- bypasses ---------------------------------------------------------------------------------
  const move = toBuilding(
    "guild/c-000961-move-is-not-size-checked",
    "A changeKind move result over 1,000 production lines opens its reading with no size refusal",
    { design: design({ changeKind: "move" }) },
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(REPO, "head-move", 3000, 6000) },
      {
        bind: { $r_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .build();

  const alreadyMet = toBuilding(
    "guild/c-000961-already-met-is-not-size-checked",
    "An AlreadyMet result is not size checked and opens its reading",
  )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "AlreadyMet",
          repo: REPO,
          head: "head-main",
          metBy: { kind: "commit", id: "head-main", title: "Order already met on main" },
        },
      },
      {
        bind: { $r_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .build();

  // --- repos without GitHub ---------------------------------------------------------------------
  const local = (id: string, title: string, lines: number, over: boolean) => {
    const b = start(id, title, { project: "local-proj", config: localConfig() })
      .answer(
        { case: "$o1", seat: "$architect", payload: design() },
        { expect: { states: { $o1: "shaped" } } },
      )
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
        { expect: { states: { $o1: "building" } } },
      );
    return over
      ? b
          .answer(
            { case: "$o1", seat: "$builder", payload: buildResult("local-svc", "head-l", lines) },
            { expect: { states: { $o1: "size-refused" }, trail: NO_READING } },
          )
          .build()
      : b
          .answer(
            { case: "$o1", seat: "$builder", payload: buildResult("local-svc", "head-l", lines) },
            {
              bind: { $r_rev: bindChild("reading", "reviewer") },
              expect: { states: { $o1: "reading" } },
            },
          )
          .build();
  };
  const local1000 = local(
    "guild/c-000961-non-github-1000-reported-lines-pass",
    "A repo without GitHub: 1,000 reported production lines pass into reading",
    1000,
    false,
  );
  const local1001 = local(
    "guild/c-000961-non-github-1001-reported-lines-refused",
    "A repo without GitHub: 1,001 reported production lines are refused before reading",
    1001,
    true,
  );

  // --- recovery: Reopen spends no reading reopen ----------------------------------------------
  const reopenFree = toBuilding(
    "guild/c-000961-size-reopen-spends-no-reading-reopen",
    "Reopening a size refusal spends no reading reopen: a project allowing one reading reopen still has it",
    {
      project: "tight",
      network: [
        ...prStubs("team/tight-svc", "head-a", 710, prod(900, 801)),
        ...prStubs("team/tight-svc", "head-b", 711, prod(300, 200)),
      ],
    },
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("tight-svc", "head-a", 1701) },
      { expect: { states: { $o1: "size-refused" }, trail: NO_READING } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("tight-svc", "head-b", 500) },
      {
        bind: { $r_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_rev", seat: "$rev", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  // --- estimates cite a merged PR of the same kind ------------------------------------------------
  const designRef = start(
    "guild/c-000961-design-cites-a-merged-pr",
    "A Design without a sizeReference is refused, and one with it is accepted",
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: withoutKey(design(), "sizeReference") },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/sizeReference", code: "missing" }],
          },
          states: { $o1: "designing" },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: design() },
      { expect: { states: { $o1: "shaped" } } },
    )
    .build();

  const big = design({
    estimatedLines: 1200,
    plan: [
      { title: "Boundary", estLines: 650 },
      { title: "Wiring", estLines: 550 },
    ],
    sizeReference: { ...SIZE_REF, pr: { ...SIZE_REF.pr, id: "479" }, prodLines: 3691 },
  });
  const designSize = start(
    "guild/c-000961-design-size-cites-a-merged-pr",
    "A design-size ruling without evidence is refused, and one citing a merged PR of the same kind is accepted",
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: big },
      {
        bind: { $ds: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      },
    )
    .bindSeat("$ds_cheap", cheapSeat("$ds"))
    .answer(
      { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("one") },
      { expect: { result: { ok: false }, states: { $o1: "design-size-judging" } } },
    )
    .answer(
      {
        case: "$ds",
        seat: "$ds_cheap",
        payload: judgeAnswer("one", [
          {
            kind: "pull-request",
            id: "488",
            title: "Merged PR 488 of the same kind: 112 production lines",
          },
        ]),
      },
      { expect: { states: { $o1: "shaped" } } },
    )
    .build();

  return [
    { fileName: "200-c-000961-replay-479.scenario.json", scenario: r479 },
    { fileName: "201-c-000961-replay-483.scenario.json", scenario: r483 },
    { fileName: "202-c-000961-replay-484.scenario.json", scenario: r484 },
    { fileName: "203-c-000961-replay-488.scenario.json", scenario: r488 },
    { fileName: "204-c-000961-replay-491-part.scenario.json", scenario: part491 },
    { fileName: "205-c-000961-bound-1000.scenario.json", scenario: exactly1000 },
    { fileName: "206-c-000961-bound-1001.scenario.json", scenario: over1000 },
    { fileName: "207-c-000961-generated-excluded.scenario.json", scenario: generated },
    { fileName: "208-c-000961-unmarked-counts.scenario.json", scenario: ungenerated },
    { fileName: "209-c-000961-move-bypass.scenario.json", scenario: move },
    { fileName: "210-c-000961-already-met-bypass.scenario.json", scenario: alreadyMet },
    { fileName: "211-c-000961-non-github-1000.scenario.json", scenario: local1000 },
    { fileName: "212-c-000961-non-github-1001.scenario.json", scenario: local1001 },
    { fileName: "213-c-000961-size-reopen-free.scenario.json", scenario: reopenFree },
    { fileName: "214-c-000961-design-size-ref.scenario.json", scenario: designRef },
    { fileName: "215-c-000961-design-size-evidence.scenario.json", scenario: designSize },
  ];
}
