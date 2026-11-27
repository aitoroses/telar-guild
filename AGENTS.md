# telar-guild

An installation of telar: roles, protocols, message kinds, judgments, reactions, queries, panels and project kinds, agnostic of any team. A team's areas, projects, seating and accounts live in its `telar-guild-config`.

- The spec is [telar-guild#1](https://github.com/aitoroses/telar-guild/issues/1). Its reasons are the decisions on [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29).
- Words: telar's GLOSSARY.md, plus this repo's GLOSSARY.md once it exists.
- Every behavior is proved by a scenario in `telar.scenario/1` form, written with the scenario templates or builder and linked to its user story.
- Clean room: nothing from operator enters this repo except as distilled evidence.
- Before writing Effect code, read `node_modules/effect/AGENTS.md` and import Effect via subpaths (for example `effect/Effect`).
- Run `just check` before every review.
- Never an agent as co-author.
