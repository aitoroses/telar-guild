# The desk's look is Loom

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 59, 68, 83 and 84.

On 2026-11-27 the User (Aitor) approved the Loom direction as the desk's final look (decision 84): a near-black base with a 12-step gray scale, white as the action color, red, amber and green for state only, six muted account dyes, the woven mark, the loom visualization, and the styleguide in `?view=system` (telar-guild branch `prototype/desk-v3-fable` at d30c7a6).

It was reached in rounds:

1. A high-fidelity mock first (decision 59): animated and dark, with real data from the factory's store, to set the visual direction and the information, built by Antigravity (guild branch `prototype/desk-mock`). It did not reach the bar: invented data, the wrong context, too much scrolling and too many cards ([ADR 0028](0028-the-desks-first-screen-answers-three-questions-without-scrolling.md)).
2. Three visual directions in parallel, by Antigravity, Claude Opus and Sol, of the same screen on desktop and phone (decision 68). The User would pick one or graft several, and the winner would be polished and animated.
3. The User approved a graft of the three (decision 83, telar-guild branch `prototype/desk-v2-opus` at b059fd5): Opus's structure, Sol's typography and calm, and Antigravity's master-detail queue, quota bars and inline anomaly actions.
4. The User then asked for a step up: a finished product, not a generated dashboard, with a distinctive design system and colors, no purple, a new logo, closer to Vercel, and more polished controls. A Fable designer, the User's explicit choice, took Sol's direction there with the data unchanged (branch `prototype/desk-v3-fable`), and its result is the final design for the desk's home. That result is Loom.

## Consequences

- The prototype (telar-guild branch `prototype/desk-v3-fable`) is the visual reference, not code to merge. The clean-room panels work rebuilds it ([ADR 0001](0001-guild-is-rebuilt-from-its-spec-in-a-clean-room.md)).
- Three fixes go into that rebuild: no uppercase monospace eyebrow labels; the phone's sticky action bar stays off the first option's text; and the toast covers no row.
- The five open choices of the Loom round were accepted, the fifth changed by the toast fix.

## Status

Accepted
