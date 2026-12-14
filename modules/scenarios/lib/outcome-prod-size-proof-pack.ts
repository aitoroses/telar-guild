import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
} from "../../config/index.ts";
import { SMALL_DESIGN, bindChild, buildResult, outcomeConfig } from "./outcome-template.ts";
import {
  RECORDED_2026_12_09_PRS,
  type RecordedPrFile,
  type RecordedPrFixture,
} from "./recorded-2026-12-09-prs.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// The observer records the actual diff during review, regardless of the estimate.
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
type StubFile = PrFile | RecordedPrFile;
const file = (filename: string, lines: number): PrFile => ({ filename, lines });
const fileJson = (entry: StubFile) => {
  if ("additions" in entry) {
    return {
      sha: "f".repeat(40),
      filename: entry.filename,
      status: "modified",
      additions: entry.additions,
      deletions: entry.deletions,
      changes: entry.additions + entry.deletions,
    };
  }
  const additions = Math.ceil(entry.lines * 0.7);
  const deletions = entry.lines - additions;
  return {
    sha: "f".repeat(40),
    filename: entry.filename,
    status: "modified",
    additions,
    deletions,
    changes: entry.lines,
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

function ancestorAttribute404Stubs(base: string, head: string, files: readonly StubFile[]) {
  const dirs = new Set<string>();
  for (const entry of files) {
    const parts = entry.filename.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join("/"));
    }
  }
  return [...dirs].map((dir) =>
    stub(`${base}/contents/${dir}/.gitattributes?ref=${head}`, { message: "Not Found" }, 404),
  );
}

function prStubs(
  slug: string,
  head: string,
  number: number,
  files: readonly StubFile[],
  gitattributes?: string,
  baseInfo: { readonly ref: string; readonly sha: string } = { ref: "main", sha: "0".repeat(40) },
) {
  const base = `/repos/${slug}`;
  const pull = {
    number,
    state: "open",
    head: { sha: head },
    base: baseInfo,
    html_url: `https://github.com/${slug}/pull/${number}`,
    merged_at: null,
    merge_commit_sha: null,
  };
  const list = files.map(fileJson);
  const hasRootAttrs = gitattributes !== undefined && gitattributes.length > 0;
  const attrs = !hasRootAttrs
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
    ...(hasRootAttrs ? ancestorAttribute404Stubs(base, head, files) : []),
  ];
}

function recordedPr(number: number): RecordedPrFixture {
  const found = RECORDED_2026_12_09_PRS.find((entry) => entry.number === number);
  if (found === undefined) throw new Error(`missing recorded PR fixture #${String(number)}`);
  return found;
}

const recordedPrStubs = (slug: string, fixture: RecordedPrFixture) =>
  prStubs(
    slug,
    fixture.headSha,
    fixture.number,
    fixture.files,
    fixture.gitattributes.length > 0 ? fixture.gitattributes : undefined,
    { ref: fixture.baseRef, sha: fixture.baseSha },
  );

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

const observed = (ok: boolean) =>
  ({
    scope: "all",
    contains: [{ kind: "check-observed", check: "result.diff", ok }],
  }) as const;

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

function fitsRecordedRoot(id: string, title: string, fixture: RecordedPrFixture, reported: number) {
  const totalLines = fixture.files.reduce((sum, f) => sum + f.additions + f.deletions, 0);
  return toBuilding(id, title, { network: recordedPrStubs(SLUG, fixture) })
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: buildResult(REPO, fixture.headSha, reported, totalLines),
      },
      {
        bind: { $r_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" }, trail: observed(true) },
      },
    )
    .build();
}

export function buildOutcomeProdSizeProofScenarios(): readonly NamedScenarioFile[] {
  const historical = [479, 483, 484, 488, 491].map((number, i) => ({
    fileName: `${200 + i}-c-000961-replay-${number}.scenario.json`,
    scenario: fitsRecordedRoot(
      `guild/c-000961-replay-${number}`,
      `Recorded PR #${number} opens review even when the reported count differs`,
      recordedPr(number),
      112,
    ),
  }));
  const exactly1000 = fitsRoot(
    "guild/c-000961-bound-1000-production-lines-passes",
    "Exactly 1,000 observed production lines pass into reading",
    700,
    prod(600, 400),
    1000,
  );
  const over1000 = fitsRoot(
    "guild/c-000961-bound-1001-production-lines-reviewed",
    "1,001 observed production lines open review",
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
  const ungenerated = fitsRoot(
    "guild/c-000961-unmarked-large-file-counts",
    "The same 1,500-line file without a linguist-generated mark counts without blocking review",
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
  const local = (id: string, title: string, lines: number) => {
    const b = start(id, title, { project: "local-proj", config: localConfig() })
      .answer(
        { case: "$o1", seat: "$architect", payload: design() },
        { expect: { states: { $o1: "shaped" } } },
      )
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
        { expect: { states: { $o1: "building" } } },
      );
    return b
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
  );
  const local1001 = local(
    "guild/c-000961-non-github-1001-reported-lines-reviewed",
    "A repo without GitHub: 1,001 reported production lines open review",
    1001,
  );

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

  return [
    ...historical,
    { fileName: "205-c-000961-bound-1000.scenario.json", scenario: exactly1000 },
    { fileName: "206-c-000961-bound-1001.scenario.json", scenario: over1000 },
    { fileName: "207-c-000961-generated-excluded.scenario.json", scenario: generated },
    { fileName: "208-c-000961-unmarked-counts.scenario.json", scenario: ungenerated },
    { fileName: "209-c-000961-move-bypass.scenario.json", scenario: move },
    { fileName: "210-c-000961-already-met-bypass.scenario.json", scenario: alreadyMet },
    { fileName: "211-c-000961-non-github-1000.scenario.json", scenario: local1000 },
    { fileName: "212-c-000961-non-github-1001.scenario.json", scenario: local1001 },
    { fileName: "214-c-000961-size-reference.scenario.json", scenario: designRef },
  ];
}
