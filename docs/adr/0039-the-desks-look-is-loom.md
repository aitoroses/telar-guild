# The desk's look is Loom

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 59, 68, 83 and 84.

On 2026-11-27 the User (Aitor) approved the Loom direction as the desk's final look (decision 84): a near-black base with a 12-step gray scale, white as the action color, red, amber and green for state only, six muted account dyes, the woven mark, the loom visualization, and a styleguide in the prototype's system view.

It was reached in rounds. A first high-fidelity mock (decision 59) did not reach the bar. Three visual directions were then built in parallel for the same screen, on desktop and phone (decision 68), and the User approved a graft of the three (decision 83): one direction's structure, another's typography and calm, and the third's master-detail queue, quota bars and inline anomaly actions. The User then asked for a step up, toward a finished product rather than a generated dashboard: a distinctive design system and colors, no purple, a new logo, and more polished controls. Loom is that step.

## Consequences

- The prototype (telar-guild branch `prototype/desk-v3-fable`) is the visual reference, not code to merge. The clean-room panels work rebuilds it ([ADR 0001](0001-guild-is-rebuilt-from-its-spec-in-a-clean-room.md)).
- Three fixes go into that rebuild: no uppercase monospace eyebrow labels; the phone's sticky action bar stays off the first option's text; and the toast covers no row.
- The five open choices of the Loom round were accepted, the fifth changed by the toast fix.
