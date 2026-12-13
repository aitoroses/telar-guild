# guild owns bb, its roles and the worktrees; the Home Repo is personal

The User, 2026-11-30 (W71, UX v3 items A to K, with the architect's notes N1 to N3). Follows [telar ADR 0051](https://github.com/aitoroses/telar/blob/main/docs/adr/0051-telar-is-generic-the-boundary-with-installations-and-the-home-repo.md), which makes telar generic. Amends [ADR 0035](0035-one-home-per-kind-of-state-and-nobody-writes-state-by-hand.md) and [ADR 0062](0062-the-team-configuration-has-a-private-home.md).

Amended in place 2026-12-07 (§7): `release-please-config.json` sets `"bump-minor-pre-major": true`, so a breaking commit on 0.x proposes a minor and a new major stays the User's call. guild's `release.yml` never merges a release PR by itself. It takes the hold on a release PR that changes the major ([telar ADR 0064](https://github.com/aitoroses/telar/blob/main/docs/adr/0064-one-reusable-release-workflow-merges-release-and-workflow-prs-with-github-token.md) §6) when it calls telar's shared `release-pr.yml`.

Amended in place 2026-12-13 (§7, [ADR 0130](0130-refactor-commits-cut-a-release.md)): `release-please-config.json` lists `changelog-sections` with `refactor` visible under Refactoring, so a non-breaking refactor commit cuts a patch release like a fix. A breaking commit of any type still cuts a release and bumps the minor on 0.x.

Amended in place 2026-12-13 (§3, [telar#544](https://github.com/aitoroses/telar/issues/544)): while roles move to ACP runtimes, bb does two separate jobs. The runner wakes roles and stays the default. The surface `guild/surface/bb/1` only shows the inbox and runs `telar attach` in a bb environment terminal.

telar knows no Git, bb, project, repo or kind of role. What telar gives up, guild takes, because guild is the way of working that needs it.

1. **The Home Repo is personal.** A person's Home Repo holds their `AGENTS.md`, docs, glossaries, skills and project map, with `telar.config.ts` and `telar.lock` beside them. It replaces the private `telar-guild-config` repository as the configuration's home. telar never writes it, and the CLI does not need it as its working directory. Clones under `~/code/<project>/` are personal too, and neither telar nor guild touches them.
2. **Seats learn their duties from the wake and the brief, never from an `AGENTS.md`.** The protocol reaches a seat through its brief. Isolation from a person's global instructions comes from the provider's profile in bb.
3. **guild owns bb.** One bb project per instance points at the Home Repo. `guild/runner/bb/1` reports its identity as `{ env: "BB_THREAD_ID", value: <thread id> }`, and the wake keeps `TELAR_SEAT` as a fallback.
   - **During the migration to ACP, the runner and the surface are separate.** `guild/runner/bb/1` still wakes every role seated on it and stays guild's default runner. `guild/surface/bb/1` is an optional surface with only `{}` as its settings. In a bb environment terminal it shows telar's terminal inbox, and `telar attach` runs the runtime's resume command unchanged in the foreground on that terminal. telar holds the seat until the native program exits. Choosing the surface, for a role or with `--surface`, never changes who wakes a role. The runner and its wake path go once every automated role runs on an ACP runtime; the surface stays.
4. **guild owns which roles get a worktree.**
   - Upper roles run with the Home Repo as their working directory, so they inherit its context.
   - Code roles get a worktree. guild uses telar/std `gitWorkspace` and the `read` power to prepare `state/<inst>/repos/<repo>.git` and `state/<inst>/workspaces/<seat>/[<repo>/]` inside the roots telar grants, spawns bb with `--environment <workspace>`, and deletes the worktree in `runner.end`.
5. **What a case produces.** A workspace holds temporary work, and it goes with its seat. What must survive is a pushed commit, a pull request, a URL, or a file under `share/<inst>/artifacts/<case>/`, and the trail names it with a ref. `artifacts/<case>/` is a place, not kept storage (N3): telar never reads it, never deletes it with its case, and names it only as a `path` ref. No telar process power runs there. Guild's seats write their deliverables there themselves, at the path their runner gives them (N5, deferred by the architect, 2026-11-30).
6. **The team's live data is typed and outside `cases_hash`.** Users, commits, pull requests and conventions are typed, sit outside `cases_hash`, and reach a seat through its brief. A live case opens when someone pays a manual debt with `telar answer`, or through a source.
7. **guild publishes `dist/guild.telar.json`,** built by `telar build`, with release-please and GitHub artifact attestations. Cutting a release is the User's call (W39).

## Consequences

- `installation/installation.mjs`, `installation/installation.d.mts` and `installation/telar.lock` stop being committed. CI builds them, and `telar build` packs them into `dist/guild.telar.json` (W48 is settled).
- The per-case workspace of ADR 0035 never lands in telar's home, and the case's scratch folder goes with it.
- Story 51 of [guild#1](https://github.com/aitoroses/telar-guild/issues/1) changes in G2 (item K), in the issue itself.

## Status

Accepted
