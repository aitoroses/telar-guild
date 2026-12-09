# Guild declares views, protocol displays, role briefs, and show/2 wake prompts

2026-12-09 · outcomes c-000666, c-000678, and c-000679 (design f-034292, go f-034931), amending [ADR 0021](0021-vital-signs-are-named-queries-one-family-per-goal.md) and [ADR 0065](0065-guild-declares-queries-and-telar-runs-them.md) for `telar 5.0.0` (CLI experience v3).

Earlier ADRs declared 25 raw JSON queries (`defineQuery`), relied on fallback case titles (`outcome of ...`), left role briefs unstructured (`telar.show/1` `.cases` dumps), and left woken seats to run `telar show` on their first turn.

- **Declared views (`defineView`).** Guild replaces `defineQuery` with `defineView`, deletes `daily-status` and the 18 folded vital-sign/ack/work-reading queries, and ships three bounded views rendered by `telar` from declared column roles (`telar.view/1`): `decisions` (with `case` arg, ordered newest first so bounded 3-row sections surface the latest decisions), `vital-signs` (filterable across `family` and `measure` with `--match <text>`), and `judgment-accuracy` (from `telar/std`).
- **Protocol `display` declarations.** Every guild-authored protocol (`area`, `conversation`, `escalation`, `outcome`, `reading`, `consult`, `delegation`, and `hold`) declares `display` with a template `title`, ordered data `fields`, and a bounded `decisions` section (`{ view: "decisions", args: { case: "$case" }, show: ["ts", "role", "decision"], limit: 3 }`) on every protocol carrying decisions (`conversation`, `escalation`, `outcome`, `consult`).
- **Role `brief` maps (`RoleBriefMap`).** Every one of the 11 guild roles declares a `RoleBriefMap` with concise protocol fields and a `decisions` section (`$case` on `outcome`, `conversation`, `escalation`, and `consult`; `$parent` on `reading`), keeping compact `telar show` (`telar.show/2`) output under 8 KB per debt. Because `telar 5.0.0` rejects a role brief entry naming a protocol absent from the compiled spec, guild attaches the `delegation` brief entry to `user` and `chief-of-staff` only when `federation: true`.
- **Ambient wake context (`bbRunner` and `TELAR_SHOW_GRANT`).** `modules/world` exports the frozen exact-args process grant `TELAR_SHOW_GRANT` (`{ executable: "telar", args: ["show", "--color", "never", "--no-pager"] }`) and attaches it whenever `guild/runner/bb/1` is seated. Once per wake at `wakeBb` entry, `bbRunner` runs `telar show --color never --no-pager` with `TELAR_SEAT=<installation>/<seat>` and appends the trimmed compact text to the wake prompt across all five wake paths (fresh spawn, adopted spawn, follow-up tell, idle compaction, and account rotation), failing soft to the base prompt unchanged on error, non-zero exit, empty output, refusal (`error:`), or raw JSON (`{`).
- **Guides and docs.** Role guides (`modules/protocols/lib/roles.ts`) and `skills/guild/SKILL.md` use `telar show` and `telar case <id>` instead of `telar show .cases` / `cases[]` while keeping `telar status --all` (without flags absent from the pinned `telar 5.0.0` binary).

## Why

Declaring `display`, `brief`, and `defineView` metadata keeps all rendering generic inside `telar` with zero guild-specific CLI code. Bounding role briefs and pasting `telar.show/2` compact text into every `bbRunner` wake prompt eliminates the first-turn `telar show` round-trip and drops seat wake context from megabyte `.cases` dumps to compact per-debt briefs without risking SQLite lock contention or re-implementing `show/2` in TypeScript.

## Consequences

- `telar case <id>` renders every guild protocol's title, ordered fields, and recent decisions without fallback titles.
- `telar show` renders each role's concise brief (`telar.show/2`) under 8 KB per debt, and `bbRunner` pastes it into every wake prompt with soft fallback.
- `ADR 0021` and `ADR 0065` are amended: guild's vital signs and read declarations live in `defineView` views (`vital-signs`, `decisions`, `judgment-accuracy`) rather than separate per-measure `defineQuery` declarations.
- Existing `telar status --json` examples remain on `telar.show/1` (`view: "host"`) until a future `telar` release ships `status/2` and `--since`.

## Status

Accepted
