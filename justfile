# Same recipes locally and in CI. telar comes from ../telar-proto (link) while we discover.
bin := "node_modules/.bin"
telar := "node_modules/telar-proto"

check: fmt-check lint typecheck test hygiene spec

fmt:
    {{bin}}/oxfmt .

fmt-check:
    {{bin}}/oxfmt --check .

lint:
    {{bin}}/oxlint --type-aware --deny-warnings

# modules/installation/tests/mistakes.ts must keep failing: each line carries an @ts-expect-error.
typecheck:
    {{bin}}/tsrs --noEmit -p . || {{bin}}/tsc -p .

test:
    {{bin}}/vitest run

watch:
    {{bin}}/vitest --watch

# The graph rules on our spec: every case can end, every loop is bounded, one step at a time.
spec:
    node {{telar}}/cli/check.ts check modules/installation/index.ts

# Runs the scenarios and opens a page to step through them, each case on its protocol's graph.
viz out="/tmp/guild-story.html":
    node viz/story.ts {{out}} && open {{out}}

# Watch telar while it runs our first spec on this Mac.
live:
    TELAR_SPEC=modules/installation/first.ts TELAR_HOST=modules/world/this-mac.ts node {{telar}}/viz/live.ts

hygiene:
    typos
    taplo check
